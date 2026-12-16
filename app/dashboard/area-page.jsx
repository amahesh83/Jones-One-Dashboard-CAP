// The area overview page (revamp plan 4.3): page head, headline band, KPI grid, up to three
// charts and a side column, for whichever area the shell routes to. What to fetch and show is
// data-driven from the area's `sources` config in areas.js; this file maps each `call` key to a
// fetcher mirroring the existing report pages.
//
// Money rule: the browser only formats. Every figure displayed is a string the service returned;
// nothing is summed, netted or converted here, and a missing figure is `—` with a reason, never
// zero. The only arithmetic is bar-width scaling from exact decimal magnitudes with BigInt,
// exactly as the Invoiced page scales its company bars. Each panel keeps its own data version
// and "as of" footnote; there is no cross-service snapshot.
import { useEffect, useState } from 'react';
import { dated, text } from './api.js';
import { areaById } from './areas.js';
import styles from './area-page-styles.js';

const PAGE_TOP = 200;

async function readJson(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

async function readRows(url, signal) {
  const data = await readJson(url, signal);
  const rows = data?.value ?? [];
  if (!Array.isArray(rows)) throw new Error('The service returned an invalid rows response.');
  const version = rows[0]?.version ?? null;
  if (rows.some((row) => row.version !== version)) {
    throw Object.assign(new Error('The service returned rows from different versions.'), { code: 'VersionChanged' });
  }
  return { rows, version };
}

function summaryPayload(data, note) {
  return {
    data,
    meta: {
      version: data?.version ?? null,
      coveredFrom: data?.covered_from ?? null,
      coveredTo: data?.covered_to ?? null,
      notPublished: data?.not_published ?? [],
      readiness: data?.readiness ?? null,
      note: note ?? null,
    },
  };
}

function entityPayload({ rows, version }, note) {
  return {
    rows,
    meta: {
      version,
      coveredFrom: rows[0]?.date_from ?? null,
      coveredTo: rows[0]?.date_to ?? null,
      asOf: rows[0]?.loaded_at ?? null,
      notPublished: [],
      note: note ?? null,
    },
  };
}

const summaryUrl = (service, view) => `odata/v4/${service}/summary(companies=${text(view.companies)}${dated(view)})`;

// One fetcher per `call` key in areas.js. Each returns { payload, meta } where payload is the
// service result object for summary calls or the rows array for entity reads. Dependent reads
// mirror their report pages: supplierSpend is pinned to the Invoiced summary version it follows.
const FETCHERS = {
  'invoiced-summary': async (view, signal) => summaryPayload(await readJson(summaryUrl('invoiced', view), signal)),
  'paid-summary': async (view, signal) => summaryPayload(await readJson(summaryUrl('paid', view), signal)),
  'committed-summary': async (view, signal) => summaryPayload(await readJson(summaryUrl('committed', view), signal)),
  'open-commitment-summary': async (view, signal) => summaryPayload(
    await readJson(`odata/v4/open-commitment/summary(companies=${text(view.companies)})`, signal),
    'Dashboard dates are not applied to this summary',
  ),
  'supplier-spend': async (view, signal) => {
    const summary = await readJson(summaryUrl('invoiced', view), signal);
    const spend = await readJson(
      `odata/v4/invoiced/supplierSpend(companies=${text(view.companies)}${dated(view)},expected_version=${summary.version})`,
      signal,
    );
    if (spend.version !== summary.version) {
      throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
    }
    const payload = summaryPayload(spend, 'Supplier classes pinned to the Invoiced summary version');
    payload.meta.coveredFrom = summary.covered_from ?? null;
    payload.meta.coveredTo = summary.covered_to ?? null;
    payload.meta.notPublished = spend.not_published ?? [];
    return payload;
  },
  'po-counts-companies': async (view, signal) => entityPayload(
    await readRows(`odata/v4/po-counts/Companies?companies=${encodeURIComponent(view.companies)}&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Dashboard dates are not applied · service coverage dates shown · first 200 returned rows only',
  ),
  'po-counts-vendors': async (view, signal) => entityPayload(
    await readRows(`odata/v4/po-counts/Vendors?companies=${encodeURIComponent(view.companies)}&$orderby=company_code,vendor_code,currency&$top=${PAGE_TOP}&$skip=0`, signal),
    'Dashboard dates are not applied · vendor names are not shown · not ranked by PO count · first 200 returned rows only',
  ),
  'timing-coverage': async (view, signal) => entityPayload(
    await readRows(`odata/v4/invoice-timing/Coverage?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,loaded_at,source_invoice_count,pair_rows,ambiguous_invoices&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Dashboard dates are not applied · ambiguous invoices are unscored · first 200 returned rows only',
  ),
  'dpc-groups': async (view, signal) => entityPayload(
    await readRows(`odata/v4/down-payment-chains/Groups?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,currency,certified_period,certified_running_total,awaiting_release,released,payable,retention_held,paid,still_to_pay&$orderby=company_code,currency&$top=${PAGE_TOP}&$skip=0`, signal),
    'Dashboard dates are not applied · Certified running total is separate from period measures · first 200 returned rows only',
  ),
  'fiscal-periods': async (view, signal) => entityPayload(
    await readRows(`odata/v4/fiscal-periods/Periods?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,fiscal_year,fiscal_period,basis,currency,origin,total,lines&$orderby=company_code,fiscal_year,fiscal_period,basis,currency,origin&$top=${PAGE_TOP}&$skip=0`, signal),
    'Dashboard dates are not applied · first 200 returned rows only',
  ),
};

// --- display extraction: select returned rows/fields only, never combine amounts ---

const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : 'Document');
const originLabel = (origin) => (origin === 'NON_PO' ? 'No PO' : origin);
const valueText = (value) => (value === undefined || value === null ? '—' : String(value));
const joinLabel = (...parts) => parts.filter(Boolean).join(' · ');

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

function summaryRowsFor(payload, descriptor) {
  const rows = Array.isArray(payload?.data?.totals) ? payload.data.totals : [];
  if (descriptor.basis) return rows.filter((row) => row.basis === descriptor.basis);
  const documentRows = rows.filter((row) => row.basis === 'DOCUMENT');
  return documentRows.length ? documentRows : rows;
}

// A descriptor with no basis implicitly shows Document rows only (see summaryRowsFor) when both
// bases were returned. Say so on the panel instead of leaving the omitted Local rows silent.
function basisOmittedNote(payload, descriptor) {
  if (!payload || descriptor?.basis) return '';
  const rows = Array.isArray(payload?.data?.totals) ? payload.data.totals : [];
  const hasDocument = rows.some((row) => row.basis === 'DOCUMENT');
  const hasOtherBasis = rows.some((row) => row.basis && row.basis !== 'DOCUMENT');
  return hasDocument && hasOtherBasis
    ? 'Document-basis rows only here; Local-basis rows are omitted on this panel and are in the report.'
    : '';
}

function itemsForDescriptor(descriptor, payload) {
  if (!payload) return [];
  if (descriptor.kind === 'summary') {
    const field = descriptor.field ?? 'total';
    return summaryRowsFor(payload, descriptor).map((row) => ({
      label: joinLabel(row.company_code, row.basis ? basisLabel(row.basis) : null,
        row.origin ? originLabel(row.origin) : null, row.currency),
      value: valueText(row[field]),
      currency: row.currency ?? '',
    }));
  }
  if (descriptor.kind === 'entity') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    return rows.map((row) => ({
      label: joinLabel(row.company_code, row.currency),
      value: valueText(row[descriptor.field]),
      currency: row.currency ?? '',
    }));
  }
  if (descriptor.kind === 'supplierSpend') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    return groups.map((group) => ({
      label: joinLabel(group.company_code, basisLabel(group.basis), group.currency),
      value: valueText(group.invoiced),
      currency: group.currency ?? '',
    }));
  }
  if (descriptor.kind === 'supplierBucket') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    return groups.map((group) => {
      const bucket = (group.buckets ?? []).find((entry) => entry.bucket === descriptor.bucket);
      return {
        label: joinLabel(group.company_code, basisLabel(group.basis), group.currency),
        value: bucket ? valueText(bucket.amount) : '—',
        currency: group.currency ?? '',
      };
    });
  }
  return [];
}

function barsForChart(descriptor, payload) {
  if (!payload) return { bars: [], unit: '', extraNote: '' };
  if (descriptor.kind === 'summaryCurrency') {
    const rows = summaryRowsFor(payload, descriptor);
    const currency = rows[0]?.currency ?? '';
    const bars = rows.filter((row) => row.currency === currency).map((row) => ({
      label: joinLabel(row.company_code, row.origin ? originLabel(row.origin) : null),
      value: valueText(row[descriptor.field ?? 'total']),
      currency: row.currency ?? '',
    }));
    const notes = [];
    if (rows.some((row) => row.currency !== currency)) {
      notes.push('Only the first currency is charted here; the other currencies are in the report.');
    }
    const basisNote = basisOmittedNote(payload, descriptor);
    if (basisNote) notes.push(basisNote);
    return {
      bars,
      unit: rows[0]?.basis ? `${basisLabel(rows[0].basis)} basis · amount in ${currency}` : `Amount in ${currency}`,
      extraNote: notes.join(' '),
    };
  }
  if (descriptor.kind === 'entityCurrency') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const currencies = rows.filter((row) => row.currency).map((row) => row.currency);
    const currency = currencies[0] ?? '';
    const shown = currency ? rows.filter((row) => row.currency === currency) : rows;
    const bars = shown.map((row) => ({
      label: descriptor.field === 'po_count' && row.vendor_code
        ? joinLabel(row.company_code, row.vendor_code)
        : row.company_code,
      value: valueText(row[descriptor.field]),
      currency: row.currency ?? '',
    }));
    const unit = descriptor.valueKind === 'count'
      ? (currency ? `Count · ${currency}` : 'Count')
      : `Amount in ${currency}`;
    const notes = [];
    if (currencies.some((value) => value !== currency)) {
      notes.push('Only the first currency is charted here; the other currencies are in the report.');
    }
    if (descriptor.field === 'po_count' && rows.some((row) => row.vendor_code)) {
      notes.push('Not ranked by PO count: rows are ordered by company, vendor and currency and capped at the first 200 returned rows.');
    }
    return { bars, unit, extraNote: notes.join(' ') };
  }
  if (descriptor.kind === 'supplierClasses') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    const group = groups[0];
    if (!group) return { bars: [], unit: '', extraNote: '' };
    const bars = SUPPLIER_CLASSES.map(([key, label]) => {
      const bucket = (group.buckets ?? []).find((entry) => entry.bucket === key);
      return { label, value: bucket ? valueText(bucket.amount) : '—', currency: group.currency ?? '' };
    });
    return {
      bars,
      unit: `${group.company_code} · ${basisLabel(group.basis)} · amount in ${group.currency}`,
      extraNote: groups.length > 1 ? 'The first company group is charted here; the other groups are in the report.' : '',
    };
  }
  if (descriptor.kind === 'supplierCompany') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    const currency = groups[0]?.currency ?? '';
    const bars = groups.filter((group) => group.currency === currency).map((group) => ({
      label: joinLabel(group.company_code, basisLabel(group.basis)),
      value: valueText(group.invoiced),
      currency: group.currency ?? '',
    }));
    return { bars, unit: `Amount in ${currency}`, extraNote: groups.some((group) => group.currency !== currency) ? 'Only the first currency is charted here; the other currencies are in the report.' : '' };
  }
  if (descriptor.kind === 'fiscalPeriods') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const first = rows[0];
    if (!first) return { bars: [], unit: '', extraNote: '' };
    const sameGroup = (row) => row.company_code === first.company_code && row.basis === first.basis
      && row.currency === first.currency && row.origin === first.origin;
    const bars = rows.filter(sameGroup).map((row) => ({
      label: `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`,
      value: valueText(row.total),
      currency: row.currency ?? '',
    }));
    return {
      bars,
      unit: `${first.company_code} · ${basisLabel(first.basis)} · ${first.origin ? originLabel(first.origin) : ''} · amount in ${first.currency}`,
      extraNote: rows.some((row) => !sameGroup(row)) ? 'The first company, basis, currency and origin group is charted here; the others are in the report.' : '',
    };
  }
  return { bars: [], unit: '', extraNote: '' };
}

// Bar widths only: exact decimal magnitudes as BigInt, scaled against the largest bar, as the
// Invoiced page does. Displayed values stay the returned strings.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidths(bars) {
  let scale = 0;
  for (const bar of bars) {
    const fraction = String(bar.value).split('.')[1]?.length ?? 0;
    if (fraction > scale) scale = fraction;
  }
  const magnitudes = bars.map((bar) => exactMagnitude(bar.value, scale));
  let largest = 0n;
  for (const value of magnitudes) {
    const magnitude = value < 0n ? -value : value;
    if (magnitude > largest) largest = magnitude;
  }
  return magnitudes.map((value) => {
    const magnitude = value < 0n ? -value : value;
    return largest > 0n ? Number((magnitude * 5000n) / largest) / 100 : 0;
  });
}

// --- panel states ---

function classifyError(error) {
  if (error?.code === 'SourceNotPublished' || error?.status === 424) return 'not-published';
  if (error?.code === 'VersionChanged' || error?.status === 409) return 'version-changed';
  if (error?.status === 404) return 'unavailable';
  return 'error';
}

function emptyText(meta) {
  if (meta?.readiness === 'wrong-period') {
    return `No data for these dates. The data covers ${meta.coveredFrom ?? '—'} to ${meta.coveredTo ?? '—'}.`;
  }
  if (meta?.readiness === 'no-data') return 'No rows were returned for this selection.';
  return 'No rows were returned for this selection.';
}

function footnoteText(meta) {
  if (!meta) return '';
  const parts = [
    meta.version === null || meta.version === undefined ? 'No data version returned' : `Data version ${meta.version}`,
    meta.coveredFrom && meta.coveredTo ? `Coverage ${meta.coveredFrom} to ${meta.coveredTo}` : null,
    meta.asOf ? `Loaded ${meta.asOf}` : null,
    meta.readiness === 'partial' ? 'Partial coverage for the selected dates' : null,
    meta.notPublished?.length ? `Not published for: ${meta.notPublished.join(', ')}` : null,
    meta.note,
  ];
  return parts.filter(Boolean).join(' · ');
}

function panelFootnote(descriptor, payload) {
  return [footnoteText(payload?.meta), basisOmittedNote(payload, descriptor)].filter(Boolean).join(' · ');
}

function StatePanel({ state, label, error, meta, onRetry }) {
  if (state === 'loading') {
    return <p role="status" className="area-state"><span className="spinner" aria-hidden="true" /> Loading {label.toLowerCase()}…</p>;
  }
  if (state === 'no-scope') {
    return <p className="area-state"><strong>Choose a scope to continue.</strong> Use the scope control at the top of the page, then return — figures are only loaded for a chosen scope.</p>;
  }
  if (state === 'not-published') {
    return <p className="area-state"><strong>— Not published yet.</strong> No published data for this selection. Open the report, or try another scope.</p>;
  }
  if (state === 'unavailable') {
    return <p className="area-state"><strong>— Not available yet.</strong> This figure needs a summary the service does not publish yet. The report rows may still be available.</p>;
  }
  if (state === 'version-changed') {
    return <p role="alert" className="area-state area-state-error">The data version changed while this panel was loading, so its previous values are withheld.
      <button type="button" className="btn sm" onClick={onRetry}>Refresh</button></p>;
  }
  if (state === 'empty') {
    return <p className="area-state"><strong>— No data returned.</strong> {emptyText(meta)} An empty result does not mean a zero amount.</p>;
  }
  return <p role="alert" className="area-state area-state-error">{label} could not be loaded: {error?.message ?? 'unknown error'}.
    <button type="button" className="btn sm" onClick={onRetry}>Retry</button></p>;
}

function panelState({ hasScope, result, count }) {
  if (!hasScope) return 'no-scope';
  if (!result) return 'loading';
  if (result.status === 'error') return classifyError(result.error);
  return count > 0 ? 'ready' : 'empty';
}

// --- panels ---

function HeadlinePanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const items = result?.status === 'ready' ? itemsForDescriptor(descriptor, result.payload) : [];
  const state = panelState({ hasScope, result, count: items.length });
  const exact = items.map((item) => `${item.label}: ${item.value}${item.currency ? ` ${item.currency}` : ''}`).join(' · ');
  return (
    <section aria-label={`${descriptor.label} headline`}>
      <div className="headline-band">
        <div className="txt">
          <span className="cap">{descriptor.label}</span>
          {state === 'ready' ? (
            <div className="area-headline-figures">
              {items.map((item) => (
                <p key={`${item.label}|${item.value}`} title={exact}>
                  <span className="big">{item.value}</span>
                  {item.currency && <span className="cap"> {item.currency}</span>}
                  <span className="cap"> · {item.label}</span>
                </p>
              ))}
            </div>
          ) : (
            <span className="big" aria-hidden="true">—</span>
          )}
        </div>
        <span className="spacer" />
        <button type="button" className="linkish" onClick={() => onNavigate(descriptor.reportId)}
          aria-label={`Open report — the ${reportTitle} report`}>
          Open report <span aria-hidden="true">→</span>
        </button>
      </div>
      {state === 'ready' ? (
        <p className="area-footnote">{panelFootnote(descriptor, result.payload)}</p>
      ) : (
        <StatePanel state={state} label={descriptor.label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
    </section>
  );
}

function KpiCard({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const items = result?.status === 'ready' ? itemsForDescriptor(descriptor, result.payload) : [];
  const state = panelState({ hasScope, result, count: items.length });
  const exact = items.map((item) => `${item.label}: ${item.value}${item.currency ? ` ${item.currency}` : ''}`).join(' · ');
  const first = items[0];
  return (
    <section className="card kpi" aria-label={state === 'ready' ? `${descriptor.label}: ${exact}` : descriptor.label}>
      <span className="kpi-label">{descriptor.label}</span>
      {state === 'ready' ? (
        <>
          <p className="kpi-value" title={exact}>
            {first.value}{first.currency ? ` ${first.currency}` : ''}
          </p>
          <p className="kpi-exact" title={exact}>{exact}</p>
          <p className="kpi-status">
            <button type="button" className="linkish" onClick={() => onNavigate(descriptor.reportId)}
              aria-label={`Open report — the ${reportTitle} report`}>
              Open report <span aria-hidden="true">→</span>
            </button>
          </p>
          <p className="area-footnote">{panelFootnote(descriptor, result.payload)}</p>
        </>
      ) : (
        <>
          <p className="kpi-value" aria-hidden="true">—</p>
          <StatePanel state={state} label={descriptor.label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
        </>
      )}
    </section>
  );
}

function ChartPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const { bars, unit, extraNote } = result?.status === 'ready'
    ? barsForChart(descriptor, result.payload)
    : { bars: [], unit: '', extraNote: '' };
  const state = panelState({ hasScope, result, count: bars.length });
  const widths = state === 'ready' ? barWidths(bars) : [];
  const Heading = descriptor.featured ? 'h2' : 'h3';
  return (
    <section className={`card area-chart${descriptor.featured ? ' area-chart-featured' : ''}`} aria-label={descriptor.title}>
      <Heading>{descriptor.title}</Heading>
      {state === 'ready' && unit && <p className="area-chart-unit">{unit}</p>}
      {state === 'ready' ? (
        <div className="area-chart-bars" role="group" aria-label={descriptor.title}>
          {bars.map((bar, index) => (
            <button type="button" className="area-bar-row" key={`${bar.label}|${bar.value}|${index}`}
              onClick={() => onNavigate(descriptor.reportId)}
              aria-label={`${bar.label}: ${bar.value}${bar.currency ? ` ${bar.currency}` : ''}. Open the ${reportTitle} report.`}>
              <span className="area-bar-label">{bar.label}</span>
              <span className="area-bar-track" aria-hidden="true">
                <span className={`area-bar-fill${String(bar.value).startsWith('-') && bar.value !== '0' ? ' negative' : ''}`}
                  style={{ width: `${widths[index]}%` }} />
              </span>
              <span className="area-bar-value">{' '}{bar.value}{bar.currency ? ` ${bar.currency}` : ''}</span>
            </button>
          ))}
        </div>
      ) : (
        <StatePanel state={state} label={descriptor.title} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
      {state === 'ready' && extraNote && <p className="area-chart-note">{extraNote}</p>}
      {state === 'ready' && <p className="area-footnote">{footnoteText(result.payload.meta)}</p>}
    </section>
  );
}

function SidePanels({ reports, comingLater, needsYou, onNavigate }) {
  return (
    <aside className="area-side" aria-label="Area links and actions">
      {/* needsYou.count is the shell's whole-scope published count, not a per-area count;
          the panel copy says "across all companies in scope" so it never claims this area. */}
      {needsYou !== undefined && needsYou !== null && (
        <section className="card" aria-label="Needs you">
          <h2>Needs you</h2>
          {needsYou.count > 0 ? (
            <p><span className="area-needs-count">{needsYou.count}</span>{needsYou.label ?? 'items need attention across all companies in scope'}</p>
          ) : needsYou.count === 0 ? (
            <p>No items need you across all companies in scope.</p>
          ) : (
            <p>{needsYou.label ?? 'Needs attention across all companies in scope'}</p>
          )}
        </section>
      )}
      <section className="card" aria-label="Detailed reports">
        <h2>Detailed reports</h2>
        {reports.length ? (
          <ul className="area-report-links">
            {reports.map((report) => (
              <li key={report.id}>
                <button type="button" className="area-report-link" onClick={() => onNavigate(report.id)}
                  aria-label={`Open ${report.title} report`}>
                  <span>{report.title}</span><span aria-hidden="true">→</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No published reports for this area yet.</p>
        )}
        {comingLater.length > 0 && (
          <details className="area-coming-later">
            <summary>Coming later</summary>
            <ul className="area-report-links">
              {comingLater.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="area-report-link" onClick={() => onNavigate(entry.id)}
                    aria-label={`Open ${entry.title} (coming later)`}>
                    <span>{entry.title}</span><span className="badge illus">Coming later</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </aside>
  );
}

export function AreaPage({ areaId, view, reports = [], comingLater = [], onNavigate, needsYou }) {
  const area = areaById.get(areaId);
  const [results, setResults] = useState({});
  const [reload, setReload] = useState(0);
  const hasScope = Boolean(view?.companies);
  const scopeKey = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}`;
  const retry = () => setReload((value) => value + 1);
  const go = (id) => { if (id && onNavigate) onNavigate(id); };
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;

  useEffect(() => {
    if (!area || !view?.companies) { setResults({}); return undefined; }
    const controller = new AbortController();
    setResults({});
    const descriptors = [area.sources.headline, ...area.sources.kpis, ...area.sources.charts];
    for (const call of [...new Set(descriptors.map((descriptor) => descriptor.call))]) {
      const fetcher = FETCHERS[call];
      if (!fetcher) continue;
      fetcher(view, controller.signal)
        .then((payload) => {
          if (!controller.signal.aborted) setResults((now) => ({ ...now, [call]: { status: 'ready', payload } }));
        })
        .catch((error) => {
          if (!controller.signal.aborted) setResults((now) => ({ ...now, [call]: { status: 'error', error } }));
        });
    }
    return () => controller.abort();
    // scopeKey stands in for the view object so a fresh-but-equal scope does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaId, scopeKey, reload]);

  if (!area) {
    return (
      <>
        <style>{styles}</style>
        <div className="page-head">
          <div>
            <p className="eyebrow">Area</p>
            <h1>Area not found</h1>
            <p>This area is not registered. Open a report from the navigation instead.</p>
          </div>
        </div>
      </>
    );
  }

  const resultFor = (call) => results[call];
  const { headline, kpis, charts } = area.sources;

  return (
    <>
      <style>{styles}</style>
      <div className="page-head">
        <div>
          <p className="eyebrow">Area</p>
          <h1>{area.name}</h1>
          <p>{area.blurb}</p>
        </div>
      </div>
      <div className="area-layout">
        <div className="area-main">
          <HeadlinePanel descriptor={headline} result={resultFor(headline.call)} hasScope={hasScope}
            reportTitle={titleFor(headline.reportId, headline.label)} onNavigate={go} onRetry={retry} />
          <section aria-label={`${area.name} key figures`}>
            <div className="kpi-grid">
              {kpis.map((descriptor) => (
                <KpiCard key={`${descriptor.call}|${descriptor.label}`} descriptor={descriptor}
                  result={resultFor(descriptor.call)} hasScope={hasScope}
                  reportTitle={titleFor(descriptor.reportId, descriptor.label)} onNavigate={go} onRetry={retry} />
              ))}
            </div>
          </section>
          <section aria-label={`${area.name} charts`}>
            <div className="area-charts">
              {charts.map((descriptor) => (
                <ChartPanel key={`${descriptor.call}|${descriptor.title}`} descriptor={descriptor}
                  result={resultFor(descriptor.call)} hasScope={hasScope}
                  reportTitle={titleFor(descriptor.reportId, descriptor.title)} onNavigate={go} onRetry={retry} />
              ))}
            </div>
          </section>
        </div>
        <SidePanels reports={reports} comingLater={comingLater} needsYou={needsYou} onNavigate={go} />
      </div>
    </>
  );
}

export default AreaPage;
