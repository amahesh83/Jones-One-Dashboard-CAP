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
import { REPORT_DEFINITIONS } from './library.jsx';
import { UpcomingBadge } from './upcoming.jsx';
import styles from './area-page-styles.js';

const PAGE_TOP = 200;
const AGEING_GROUP_COLUMNS = 'version,company_code,basis,currency,bucket,age_basis,as_of,total_text,line_count';
const DATE_IGNORING_CALLS = new Set([
  'open-commitment-summary', 'po-counts-companies', 'po-counts-vendors',
  'timing-coverage', 'dpc-groups', 'fiscal-periods', 'ageing-buckets',
]);

// Page-local additions for the sectioned (Payables) layout. Kept here so the existing
// area-page-styles.js stays untouched for the other four areas' flat layout.
const SECTION_STYLES = `
.area-section { display: grid; gap: var(--s3); min-width: 0; }
.area-section + .area-section { padding-top: var(--s4); border-top: 1px solid var(--border); }
.area-section-head { display: flex; align-items: center; gap: var(--s2); }
.area-section-head h2 { margin: 0; font-size: 16px; }
.area-section-secondary .area-section-head h2 { font-size: 14px; font-weight: 700; }
.area-section-desc { margin: 0; max-width: 760px; font-size: 12px; line-height: 1.6; color: var(--muted); }
.area-section-links { margin: 0; }
.area-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--s4); }
.area-figures > * { min-width: 0; }
.area-figures > .area-headline-wide { grid-column: 1 / -1; }
.area-figures .headline-band { margin-bottom: 0; }
.area-figures .area-state { margin-top: var(--s2); }
.area-ageing-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); flex-wrap: wrap; margin-bottom: var(--s2); }
.area-ageing-head h3 { margin: 0; }
.area-ageing-note { margin: 0 0 var(--s2); font-size: 11px; line-height: 1.5; color: var(--muted); }
.area-ageing-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.area-ageing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.area-ageing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.area-ageing-table th, .area-ageing-table td { padding: 6px 8px; border-bottom: 1px solid var(--border);
  text-align: left; vertical-align: top; white-space: nowrap; }
.area-ageing-table thead th { color: var(--muted); font-size: 10px; font-weight: 700; }
.area-ageing-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.area-supporting h3 { margin: 0 0 var(--s3); font-size: 14px; }
.area-supporting-row { display: grid; gap: var(--s2); }
.area-supporting-row + .area-supporting-row { margin-top: var(--s3); padding-top: var(--s3); border-top: 1px solid var(--border); }
.area-supporting-row-label { margin: 0; font-size: 11px; font-weight: 700; color: var(--muted); overflow-wrap: anywhere; }
.area-supporting-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: var(--s2); margin: 0; }
.area-supporting-metrics > div { min-width: 0; padding: var(--s3); border: 1px solid var(--border); border-radius: var(--r-card); }
.area-supporting-metrics dt { font-size: 11px; line-height: 1.4; color: var(--muted); }
.area-supporting-metrics dd { margin: 2px 0 0; font-size: 16px; font-weight: 750; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.area-upcoming { border-style: dashed; }
.area-upcoming-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); margin-bottom: var(--s2); }
.area-upcoming h3 { margin: 0; font-size: 14px; }
.area-upcoming p { margin: 0 0 var(--s2); font-size: 12px; line-height: 1.6; color: var(--muted); }
.area-upcoming p strong { color: var(--text); }
.area-upcoming p:last-child { margin-bottom: 0; }
.area-notice { border-style: dashed; }
.area-notice-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); margin-bottom: var(--s2); }
.area-notice h3 { margin: 0; font-size: 14px; }
.area-notice p { margin: 0; font-size: 12px; line-height: 1.6; color: var(--muted); }
.area-how { margin-top: var(--s3); font-size: 11px; line-height: 1.5; color: var(--muted); }
.area-how summary { cursor: pointer; font-weight: 700; color: color-mix(in srgb, var(--accent2) 70%, var(--text)); }
.area-how p { margin: var(--s2) 0 0; }
`;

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
    payload.meta.readiness = spend.readiness ?? summary.readiness ?? null;
    payload.meta.notPublished = spend.not_published ?? [];
    return payload;
  },
  'po-counts-companies': async (view, signal) => entityPayload(
    await readRows(`odata/v4/po-counts/Companies?companies=${encodeURIComponent(view.companies)}&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Service coverage dates shown · first 200 returned rows only',
  ),
  'po-counts-vendors': async (view, signal) => entityPayload(
    await readRows(`odata/v4/po-counts/Vendors?companies=${encodeURIComponent(view.companies)}&$orderby=company_code,vendor_code,currency&$top=${PAGE_TOP}&$skip=0`, signal),
    'Vendor names are not shown · not ranked by PO count · first 200 returned rows only',
  ),
  'timing-coverage': async (view, signal) => entityPayload(
    await readRows(`odata/v4/invoice-timing/Coverage?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,loaded_at,source_invoice_count,pair_rows,ambiguous_invoices&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Ambiguous invoices are unscored · first 200 returned rows only',
  ),
  'dpc-groups': async (view, signal) => entityPayload(
    await readRows(`odata/v4/down-payment-chains/Groups?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,currency,certified_period,certified_running_total,awaiting_release,released,payable,retention_held,paid,still_to_pay&$orderby=company_code,currency&$top=${PAGE_TOP}&$skip=0`, signal),
    'Certified running total is separate from period measures · Paid is posted money, kept separate from requests · no FI totals · first 200 returned rows only',
  ),
  'fiscal-periods': async (view, signal) => entityPayload(
    await readRows(`odata/v4/fiscal-periods/Periods?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,fiscal_year,fiscal_period,basis,currency,origin,total,lines&$orderby=company_code,fiscal_year,fiscal_period,basis,currency,origin&$top=${PAGE_TOP}&$skip=0`, signal),
    'First 200 returned rows only',
  ),
  // The Payables Ageing read (Coverage then Groups pinned to the returned publication version),
  // same entities the Payables Ageing report uses. Only the exact bucket rows are returned; the
  // page shows each bucket separately and never adds buckets, bases or currencies together.
  'ageing-buckets': async (view, signal) => {
    const companies = encodeURIComponent(view.companies);
    const coverage = await readRows(
      `odata/v4/payables-ageing/Coverage?companies=${companies}&$select=version&$orderby=company_code,basis,currency&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    const pin = coverage.version === null ? '' : `&expected_version=${coverage.version}`;
    const groups = await readRows(
      `odata/v4/payables-ageing/Groups?companies=${companies}${pin}&$select=${AGEING_GROUP_COLUMNS}&$orderby=company_code,basis,currency,bucket&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw Object.assign(new Error('Payables Ageing coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
    }
    return {
      rows: groups.rows,
      meta: {
        version: coverage.version ?? groups.version,
        coveredFrom: null,
        coveredTo: null,
        asOf: null,
        notPublished: [],
        readiness: null,
        note: 'Age buckets shown as returned · first 200 returned rows only · buckets are partial when more exist',
      },
    };
  },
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
      // Include basis, origin and fiscal period only when the entity returns them (for example
      // fiscal periods); the other entity reads have none of these fields and keep their
      // company/currency label.
      label: joinLabel(
        row.company_code,
        row.basis ? basisLabel(row.basis) : null,
        row.origin ? originLabel(row.origin) : null,
        row.currency,
        row.fiscal_year && row.fiscal_period !== undefined && row.fiscal_period !== null
          ? `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`
          : null,
      ),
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
      ? (descriptor.field === 'po_count'
        ? (currency ? `PO count · currency ${currency} (not spend)` : 'PO count (not spend)')
        : (currency ? `Count · ${currency}` : 'Count'))
      : `Amount in ${currency}`;
    const notes = [];
    if (currencies.some((value) => value !== currency)) {
      notes.push('Only the first currency is charted here; the other currencies are in the report.');
    }
    if (descriptor.field === 'po_count' && rows.some((row) => row.vendor_code)) {
      notes.push('This is a sample, not a ranking. Not ranked by PO count: rows are ordered by company, vendor and currency and capped at the first 200 returned rows. Purchase order counts are not spend.');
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

function emptyMessage(meta) {
  if (meta?.readiness === 'wrong-period') {
    return {
      title: '— No rows for this date range.',
      body: `The published data covers ${meta.coveredFrom ?? '—'} to ${meta.coveredTo ?? '—'}. Widen or change the date range. An empty result does not mean a zero amount.`,
    };
  }
  return {
    title: '— No matching rows.',
    body: 'No rows were returned for this selection. An empty result does not mean a zero amount.',
  };
}

function footnoteText(meta, asOfLabel = 'Loaded', source = null) {
  if (!meta) return '';
  const parts = [
    source,
    meta.version === null || meta.version === undefined ? 'No data version returned' : `Data version ${meta.version}`,
    meta.coveredFrom && meta.coveredTo ? `Coverage ${meta.coveredFrom} to ${meta.coveredTo}` : null,
    meta.asOf ? `${asOfLabel} ${meta.asOf}` : null,
    meta.readiness === 'partial' ? 'Partial coverage for the selected dates' : null,
    meta.notPublished?.length ? `Not published for: ${meta.notPublished.join(', ')}` : null,
    meta.note,
  ];
  return parts.filter(Boolean).join(' · ');
}

function panelFootnote(descriptor, payload) {
  return [
    footnoteText(payload?.meta, descriptor?.asOfLabel ?? 'Loaded', descriptor?.source ?? null),
    basisOmittedNote(payload, descriptor),
  ].filter(Boolean).join(' · ');
}

function StatePanel({ state, label, error, meta, onRetry }) {
  if (state === 'loading') {
    return <p role="status" className="area-state"><span className="spinner" aria-hidden="true" /> Loading {label.toLowerCase()}…</p>;
  }
  if (state === 'no-scope') return null;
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
    const empty = emptyMessage(meta);
    return <p className="area-state"><strong>{empty.title}</strong> {empty.body}</p>;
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

function HowCalculated({ descriptor }) {
  const definition = descriptor.definitionId ? REPORT_DEFINITIONS[descriptor.definitionId] : null;
  const extra = descriptor.how ?? null;
  if (!definition && !extra) return null;
  return (
    <details className="area-how">
      <summary>How this is calculated</summary>
      {definition && <p>{definition}</p>}
      {extra && <p>{extra}</p>}
    </details>
  );
}

function HeadlinePanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const items = result?.status === 'ready' ? itemsForDescriptor(descriptor, result.payload) : [];
  const state = panelState({ hasScope, result, count: items.length });
  const exact = items.map((item) => `${item.label}: ${item.value}${item.currency ? ` ${item.currency}` : ''}`).join(' · ');
  return (
    <section className={items.length > 1 ? 'area-headline-wide' : undefined}
      aria-label={`${descriptor.label} headline`}>
      <div className="headline-band">
        <div className="txt">
          <span className="cap">{descriptor.label}</span>
          {state === 'ready' ? (
            <div className="area-headline-figures">
              {items.map((item) => (
                <p key={`${item.label}|${item.value}`} title={exact}>
                  <span className="area-headline-amount">
                    <span className="big">{item.value}</span>
                    {item.currency && <span className="cap">{item.currency}</span>}
                  </span>
                  <span className="cap area-headline-label">{item.label}</span>
                </p>
              ))}
            </div>
          ) : (
            <span className="big" aria-hidden="true">—</span>
          )}
        </div>
        <button type="button" className="linkish" onClick={() => onNavigate(descriptor.reportId)}
          aria-label={`Open report — the ${reportTitle} report`}>
          Open report <span aria-hidden="true">→</span>
        </button>
      </div>
      {state === 'ready' ? (
        <>
          <p className="area-footnote">{panelFootnote(descriptor, result.payload)}</p>
          <HowCalculated descriptor={descriptor} />
        </>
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

function ChartPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry, headingLevel }) {
  const { bars, unit, extraNote } = result?.status === 'ready'
    ? barsForChart(descriptor, result.payload)
    : { bars: [], unit: '', extraNote: '' };
  const state = panelState({ hasScope, result, count: bars.length });
  const widths = state === 'ready' ? barWidths(bars) : [];
  const Heading = headingLevel ?? (descriptor.featured ? 'h2' : 'h3');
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
      {state === 'ready' && <p className="area-footnote">{footnoteText(result.payload.meta, descriptor.asOfLabel ?? 'Loaded', descriptor.source ?? null)}</p>}
      {state === 'ready' && <HowCalculated descriptor={descriptor} />}
    </section>
  );
}

// Supporting detail under a section title (e.g. Invoice Timing coverage counts): returned fields
// shown as labelled values, never a headline figure or a KPI card.
function SupportingPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const rows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  const state = panelState({ hasScope, result, count: rows.length });
  const metrics = Array.isArray(descriptor.metrics) ? descriptor.metrics : [];
  return (
    <section className="card area-supporting" aria-label={descriptor.label}>
      <h3>{descriptor.label}</h3>
      {state === 'ready' ? (
        <>
          {rows.map((row, index) => (
            <div className="area-supporting-row" key={`${row.company_code ?? 'row'}|${index}`}>
              <p className="area-supporting-row-label">{joinLabel(row.company_code, row.currency)}</p>
              <dl className="area-supporting-metrics">
                {metrics.map((metric) => {
                  const value = valueText(row[metric.field]);
                  return (
                    <div key={metric.field} data-field={metric.field}>
                      <dt>{metric.label}</dt>
                      <dd>{value}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          ))}
          <p className="kpi-status">
            <button type="button" className="linkish" onClick={() => onNavigate(descriptor.reportId)}
              aria-label={`Open report — the ${reportTitle} report`}>
              Open report <span aria-hidden="true">→</span>
            </button>
          </p>
          <p className="area-footnote">{footnoteText(result.payload.meta, descriptor.asOfLabel ?? 'Loaded', descriptor.source ?? null)}</p>
          <HowCalculated descriptor={descriptor} />
        </>
      ) : (
        <StatePanel state={state} label={descriptor.label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
    </section>
  );
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function ageBasisText(value) {
  return value === null || value === undefined || value === ''
    ? 'Finance basis decision pending'
    : String(value);
}

// Payables Ageing buckets inside the Supplier invoices & payments section: each returned bucket
// keeps its exact amount, company, basis, currency, age basis and as-of date. No bucket, basis
// or currency is summed, and no combined total is shown.
function AgeingBucketsPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const rows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  const state = panelState({ hasScope, result, count: rows.length });
  return (
    <section className="card area-supporting area-ageing" aria-label={descriptor.label}>
      <div className="area-ageing-head">
        <h3>{descriptor.label}</h3>
        <button type="button" className="linkish" onClick={() => onNavigate(descriptor.reportId)}
          aria-label={`Open ageing report — the ${reportTitle} report`}>
          Open ageing report <span aria-hidden="true">→</span>
        </button>
      </div>
      {state === 'ready' ? (
        <>
          <p className="area-ageing-note">Open amount for each company, basis, currency and age bucket as returned, with the published age basis and as-of date shown verbatim. Buckets, bases and currencies are kept separate; no combined total is calculated.</p>
          <div className="area-ageing-table-wrap" role="region" aria-label="Invoice age bucket rows" tabIndex={0}
            onKeyDown={scrollTableWithKeyboard}>
            <table className="area-ageing-table">
              <caption className="visually-hidden">Open supplier invoice age buckets by company, basis, currency, age basis and as-of date as returned</caption>
              <thead>
                <tr>
                  <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
                  <th scope="col">Bucket</th><th scope="col">Open amount</th><th scope="col">Age basis</th>
                  <th scope="col">As of</th><th scope="col">Lines</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.bucket}`}>
                    <th scope="row">{valueText(row.company_code)}</th>
                    <td>{valueText(row.basis)}</td>
                    <td>{valueText(row.currency)}</td>
                    <td>{valueText(row.bucket)}</td>
                    <td className="amount">{valueText(row.total_text)}</td>
                    <td>{ageBasisText(row.age_basis)}</td>
                    <td>{valueText(row.as_of)}</td>
                    <td className="amount">{valueText(row.line_count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="area-footnote">{footnoteText(result.payload.meta, descriptor.asOfLabel ?? 'Loaded', descriptor.source ?? null)}</p>
          <HowCalculated descriptor={descriptor} />
        </>
      ) : (
        <StatePanel state={state} label={descriptor.label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
    </section>
  );
}

function UnavailablePanel({ item }) {
  return (
    <div className="card area-notice" role="group" aria-label={`${item.title}: Unavailable`}>
      <div className="area-notice-head">
        <h3>{item.title}</h3>
        <span className="badge illus">Unavailable</span>
      </div>
      <p>{item.reason}</p>
    </div>
  );
}

function UpcomingPanel({ item, showTitle, onNavigate }) {
  return (
    <div className="card area-upcoming" role="group" aria-label={`${item.title}: Upcoming`}>
      <div className="area-upcoming-head">
        {showTitle && <h3>{item.title}</h3>}
        <UpcomingBadge />
      </div>
      <p><strong>Missing dependency:</strong> {item.dependency}</p>
      <p><strong>Owner:</strong> {item.owner}</p>
      {item.id && (
        <button type="button" className="linkish" onClick={() => onNavigate(item.id)}
          aria-label={`Open upcoming destination — ${item.title}`}>
          Open upcoming destination <span aria-hidden="true">→</span>
        </button>
      )}
    </div>
  );
}

function SectionDescription({ section }) {
  const definitions = (section.definitionIds ?? []).map((id) => REPORT_DEFINITIONS[id]).filter(Boolean);
  const parts = [section.description, ...definitions].filter(Boolean);
  if (!parts.length) return null;
  return <p className="area-section-desc">{parts.join(' ')}</p>;
}

function SectionBlock({ areaId, section, resultFor, hasScope, titleFor, onNavigate, onRetry }) {
  const headingId = `area-section-${areaId}-${section.id}`;
  const reportTitleFor = (descriptor, fallback) => descriptor.reportTitle ?? titleFor(descriptor.reportId, fallback);
  return (
    <section className={`area-section${section.secondary ? ' area-section-secondary' : ''}`} aria-labelledby={headingId}>
      <div className="area-section-head">
        <h2 id={headingId}>{section.title}</h2>
      </div>
      <SectionDescription section={section} />
      {Array.isArray(section.links) && section.links.length > 0 && (
        <p className="area-section-links">
          {section.links.map((link) => (
            <button key={link.reportId} type="button" className="linkish" onClick={() => onNavigate(link.reportId)}
              aria-label={link.ariaLabel ?? `${link.label} — the ${titleFor(link.reportId, link.label)} report`}>
              {link.label} <span aria-hidden="true">→</span>
            </button>
          ))}
        </p>
      )}
      {Array.isArray(section.figures) && section.figures.length > 0 && (
        <div className="area-figures">
          {section.figures.map((descriptor) => (
            <HeadlinePanel key={`${descriptor.call}|${descriptor.label}`} descriptor={descriptor}
              result={resultFor(descriptor.call)} hasScope={hasScope}
              reportTitle={reportTitleFor(descriptor, descriptor.label)} onNavigate={onNavigate} onRetry={onRetry} />
          ))}
        </div>
      )}
      {Array.isArray(section.supporting) && section.supporting.length > 0 && section.supporting.map((descriptor) => (
        descriptor.kind === 'ageingBuckets' ? (
          <AgeingBucketsPanel key={`${descriptor.call}|${descriptor.label}`} descriptor={descriptor}
            result={resultFor(descriptor.call)} hasScope={hasScope}
            reportTitle={reportTitleFor(descriptor, descriptor.label)} onNavigate={onNavigate} onRetry={onRetry} />
        ) : (
          <SupportingPanel key={`${descriptor.call}|${descriptor.label}`} descriptor={descriptor}
            result={resultFor(descriptor.call)} hasScope={hasScope}
            reportTitle={reportTitleFor(descriptor, descriptor.label)} onNavigate={onNavigate} onRetry={onRetry} />
        )
      ))}
      {(section.unavailable ?? []).map((item) => (
        <UnavailablePanel key={item.id ?? item.title} item={item} />
      ))}
      {Array.isArray(section.charts) && section.charts.length > 0 && (
        <div className="area-charts">
          {section.charts.map((descriptor) => (
            <ChartPanel key={`${descriptor.call}|${descriptor.title}`} descriptor={descriptor}
              result={resultFor(descriptor.call)} hasScope={hasScope}
              reportTitle={reportTitleFor(descriptor, descriptor.title)} onNavigate={onNavigate} onRetry={onRetry}
              headingLevel="h3" />
          ))}
        </div>
      )}
      {(section.upcoming ?? []).map((item) => (
        <UpcomingPanel key={item.id ?? item.title} item={item} showTitle={item.title !== section.title} onNavigate={onNavigate} />
      ))}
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

function descriptorsFor(sources) {
  if (Array.isArray(sources.sections)) {
    return sources.sections.flatMap((section) => [
      ...(section.figures ?? []),
      ...(section.charts ?? []),
      ...(section.supporting ?? []),
    ]);
  }
  return [sources.headline, ...sources.kpis, ...sources.charts];
}

function ignoresDashboardDates(sources) {
  return descriptorsFor(sources).some((descriptor) => DATE_IGNORING_CALLS.has(descriptor.call));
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
    for (const call of [...new Set(descriptorsFor(area.sources).map((descriptor) => descriptor.call))]) {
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
  const { headline, kpis, charts, sections } = area.sources;
  const dateNote = hasScope && ignoresDashboardDates(area.sources);
  // Sectioned areas already list their own upcoming items in the main column, so keep the same
  // destination out of the sidebar Coming-later list: each destination is listed once.
  const sectionUpcomingIds = new Set(
    (Array.isArray(sections) ? sections : []).flatMap((section) => (section.upcoming ?? []).map((item) => item.id)),
  );
  const sidebarComingLater = comingLater.filter((entry) => !sectionUpcomingIds.has(entry.id));

  return (
    <>
      <style>{styles}{SECTION_STYLES}</style>
      <div className="page-head">
        <div>
          <p className="eyebrow">Area</p>
          <h1>{area.name}</h1>
          <p>{area.blurb}</p>
        </div>
      </div>
      <div className="area-layout">
        <div className="area-main">
          {!hasScope && (
            <p role="status" className="area-state area-scope-notice"><strong>Choose a scope to continue.</strong> Use the scope control at the top of the page, then return — figures are only loaded for a chosen scope.</p>
          )}
          {dateNote && (
            <p className="area-page-note">Dashboard dates are not applied to some panels on this page; those panels show the service coverage or publication dates returned.</p>
          )}
          {Array.isArray(sections) ? sections.map((section) => (
            <SectionBlock key={section.id} areaId={area.id} section={section} resultFor={resultFor}
              hasScope={hasScope} titleFor={titleFor} onNavigate={go} onRetry={retry} />
          )) : (
            <>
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
            </>
          )}
        </div>
        <SidePanels reports={reports} comingLater={sidebarComingLater} needsYou={needsYou} onNavigate={go} />
      </div>
    </>
  );
}

export default AreaPage;
