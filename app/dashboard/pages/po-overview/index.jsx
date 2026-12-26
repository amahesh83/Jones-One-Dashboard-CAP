import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { panelStateForFailure, typedCount } from './procurement-cf.js';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
  safeServiceMessage,
} from '../../service-state.js';
// Procurement's front door inside ReportFrame. It leads with the answer
// (ordered value and remaining PO value), then PO counts, receipt activity and
// lifecycle. Four datasets are read on this page and each keeps its own
// version, loading state and error state: PO counts, Open Commitment (with Age
// of open POs as its breakdown), and lifecycle. No card implies a shared
// snapshot with another service, and no browser code sums, nets or converts
// money. Ordered value and receipt activity link to their existing reports;
// this page adds no server call and no route.
//
// Overview leads with the answer and the plain-English sections. Rows shows the
// same tables in full. Exports holds every service's export buttons on the
// Exports tab only, each pinned to the version its card shows.
//
// Slice drill-down: activating a company in the PO counts chart sets a slice
// of company_code, a field on every service's rows, so every service
// re-queries the server with a $filter. Clearing the slice restores the
// unfiltered reads. Exports always cover the full company scope.
import { Fragment, useEffect, useRef, useState } from 'react';
import { request, text } from '../../api.js';
import { decodeGroupKey, encodeGroupKey } from '../../po-ageing-key.js';
import { EUR_NOTHING_PUBLISHED, eurReason, eurTableStyles, useEurProbe } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { LIFECYCLE_SERVICE, OrderStatusesEur, OrderStatusesEurExport, PAYMENT_ONLY } from './eur.jsx';
import { parseSlice, serializeSlice } from '../../report-slice.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText, listText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';

const PAGE_SIZE = 200;
const CHART_PREVIEW_SIZE = 8;
const PO_OVERVIEW_NOTES = notesFor('po-overview');
const PO_AGEING_SERVICE = 'odata/v4/po-ageing/';
const AGE_PAGE_SIZE = 25;
const DETAIL_PAGE_SIZE = 50;
const AGE_SORTS = ['open_commitment', 'service', 'bucket'];
const AGE_LIST_STORAGE = 'jod-po-overview-age-list';
const AGE_COLUMN_COUNT = 9;

function parsedRoute(routeSlice) {
  const parsed = parseSlice(routeSlice ?? '');
  return {
    company: typeof parsed.company === 'string' ? parsed.company : null,
    ageGroup: typeof parsed.ageGroup === 'string' ? parsed.ageGroup : null,
  };
}

function sliceText(company, ageGroup) {
  const next = {};
  if (company) next.company = company;
  if (ageGroup) next.ageGroup = ageGroup;
  return serializeSlice(next) || null;
}

function listStateKey(view) {
  try {
    const location = window.location;
    const path = `${location.pathname}${location.hash.split('?')[0]}`;
    return `${AGE_LIST_STORAGE}:${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}|${path}`;
  } catch {
    return `${AGE_LIST_STORAGE}:${view?.companies ?? ''}`;
  }
}

function readListState(view) {
  try {
    const raw = window.sessionStorage.getItem(listStateKey(view));
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    const filters = saved.filters && typeof saved.filters === 'object'
      && typeof saved.filters.company_code === 'string'
      && /^[A-Za-z0-9]{1,4}$/.test(saved.filters.company_code)
      ? {
        company_code: saved.filters.company_code,
        label: typeof saved.filters.label === 'string' ? saved.filters.label : `Company ${saved.filters.company_code}`,
      }
      : null;
    return {
      filters,
      tab: saved.tab === 'rows' || saved.tab === 'exports' ? saved.tab : 'overview',
      expandedGroup: typeof saved.expandedGroup === 'string' ? saved.expandedGroup : null,
      sort: AGE_SORTS.includes(saved.sort) ? saved.sort : 'open_commitment',
      page: Number.isInteger(saved.page) && saved.page >= 0 ? saved.page : 0,
      scroll: typeof saved.scroll === 'number' && Number.isFinite(saved.scroll) && saved.scroll >= 0 ? saved.scroll : 0,
      focusTarget: typeof saved.focusTarget === 'string' ? saved.focusTarget : null,
    };
  } catch {
    return null;
  }
}

function writeListState(view, saved) {
  try {
    window.sessionStorage.setItem(listStateKey(view), JSON.stringify(saved));
  } catch {
    // Saving list state is a convenience; storage may be unavailable.
  }
}

function focusByTarget(target) {
  if (!target || typeof document === 'undefined') return false;
  for (const node of document.querySelectorAll('[data-focus-id]')) {
    if (node.getAttribute('data-focus-id') === target) {
      node.focus();
      return true;
    }
  }
  return false;
}
const KEYS = ['counts', 'commitment', 'ageing', 'lifecycle'];
const EMPTY = { loading: true, loadingMore: null, data: null, error: null };
const LISTS = {
  counts: { service: 'odata/v4/po-counts/', entity: 'Companies', export: 'exportCompanies', file: 'po-counts',
    fields: 'version,company_code,date_from,date_to,po_headers,po_lines', order: 'company_code' },
  commitment: { service: 'odata/v4/open-commitment/', entity: 'Groups', export: 'exportGroups', file: 'open-commitment',
    fields: 'version,company_code,category,basis,currency,open_commitment,line_count', order: 'company_code,basis,currency,category' },
  lifecycle: { service: 'odata/v4/lifecycle/', entity: 'Statuses', export: 'exportStatuses', file: 'lifecycle-statuses',
    fields: 'version,company_code,group_kind,category,dimension,status,currency,line_count,document_net',
    order: 'company_code,group_kind,category,dimension,status,currency' },
};
const AGEING = {
  service: 'odata/v4/commitment-ageing/',
  Coverage: { fields: 'version,company_code,business_date,time_zone,metric_revision,max_lookback_days,categories,included_states,included_lines,lines_outside_window,lines_truncated', order: 'company_code' },
  Groups: { fields: 'version,company_code,basis,currency,category,bucket,open_commitment,lines', order: 'company_code,basis,currency,category,bucket' },
};
const INITIAL = () => Object.fromEntries(KEYS.map((key) => [key, { ...EMPTY }]));

// Plain-English definitions reused from the Reports library where they exist.
const DEFINITIONS = {
  openCommitment: 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
  commitmentAgeing: 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
  poCounts: 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
  received: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
  committed: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
};

// Valuation, exclusions and the date rule for each section's disclosure.
const CALC = {
  ordered: [
    'Valuation: signed purchase order and scheduling agreement line values, grouped by document or company local currency, company, currency and category. Returns reduce the value and currencies are never added together.',
    'Exclusions: contracts, requests for quotation and held lines stay out. Deleted lines contribute only the consumed value already recorded, or zero when none exists.',
    'Date rule: inclusive PO document dates from the dashboard date range, applied on the Committed report.',
  ],
  commitment: [
    'Valuation: remaining obligation per PO line in document or local currency, grouped by company, category, basis and currency. Delivery-complete lines use received less invoiced; otherwise net value less invoiced. Each line is floored at zero, then returns are negated. Currencies are never added together.',
    'Exclusions: deleted lines, lines with a final invoice and lines where no invoice is expected contribute zero; lines outside the included states are skipped.',
    'Date rule: a date-free snapshot. The dashboard date range and any posting-date filter do not apply, and the service returns no as-of date. Shows the latest published version.',
  ],
  ageing: [
    'Valuation: exact signed open commitment per PO line by age bucket, using the same per-line rule as remaining PO value (floor at zero, then returns negative). Document and local currency bases stay separate and currencies are never added together.',
    'Exclusions: closed, deleted and final-invoice lines contribute zero. Lines older than the look-back window or future-dated are counted separately, never dropped.',
    'Date rule: age is whole calendar days from the PO document date, not the promised delivery date, to the workspace business date. The dashboard date range and any posting-date filter do not apply.',
  ],
  counts: [
    'Valuation: counts only, no money. Distinct eligible PO documents and eligible PO lines are counted separately and are not added together.',
    'Exclusions: lines follow the configured Committed categories and included states; deleted lines remain eligible. Headers are distinct documents in the eligible line population, not stand-alone purchase order header rows.',
    'Date rule: the service coverage dates for each company are shown in the table. The dashboard date range and any posting-date filter do not apply.',
  ],
  receipt: [
    'Valuation: each included goods receipt event is valued at the current PO price and converted with the PO rate; credits subtract. Document and local currency amounts stay separate.',
    'Exclusions: receipt events are limited to the configured PO categories (default purchase orders) and goods receipts on lines the PO ledger does not exclude as unknown category. Negative net and history currency on the PO line do not drop a receipt. Receipts that cannot be valued (blank PO currency, no usable PO rate, or a history currency mismatch) are listed rather than counted.',
    'Date rule: posting date, using the dashboard date range on the Received report. This page itself does not load receipt rows.',
  ],
  lifecycle: [
    'Valuation: delivery and invoice statuses are per PO line; payment status is per invoice document and origin. Amounts stay in returned document currency and are never added across companies or currencies.',
    'Exclusions: the delivery, invoice and payment dimensions are independent and never collapsed into one sequence. Deleted lines remain as their cancelled status; credit entries follow their own rules.',
    'Date rule: this page applies no date filter and the posting-date range does not apply. Shows the latest published version; the service returns no as-of date.',
  ],
};

async function fetchRows(url, signal) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    // The request guard's typed errors (expired session, web page) stay as they are.
    if (error?.name === 'AbortError' || error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service could not be reached'), { kind: 'network' });
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service returned an unexpected response instead of JSON'), {
      status: response.status, kind: 'malformed',
    });
  }
  const { value } = payload ?? {};
  if (!Array.isArray(value)) {
    throw Object.assign(new Error('The service returned an invalid list response.'), { kind: 'malformed' });
  }
  return value;
}

function listUrl(source, companies, skip, version, slice) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = slice?.company_code
    ? `&$filter=${encodeURIComponent(`company_code eq '${String(slice.company_code).replaceAll("'", "''")}'`)}`
    : '';
  return `${source.service}${source.entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${source.fields}&$orderby=${source.order}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readList(key, companies, skip, version, signal, entity, slice = null) {
  const source = key === 'ageing' ? { service: AGEING.service, entity, ...AGEING[entity] } : LISTS[key];
  const rows = await fetchRows(listUrl(source, companies, skip, version, slice), signal);
  const foundVersion = version ?? rows[0]?.version ?? null;
  if ((rows.length && foundVersion === null) || rows.some((row) => row.version !== foundVersion)) {
    throw Object.assign(new Error(`${source.entity} rows did not come from one known version.`), { code: 'VersionChanged' });
  }
  return { rows, version: foundVersion, more: rows.length === PAGE_SIZE && foundVersion !== null };
}

async function readAgeing(companies, signal, slice = null) {
  let coverage = await readList('ageing', companies, 0, null, signal, 'Coverage', slice);
  let version = coverage.version;
  let groups;
  if (version !== null) groups = await readList('ageing', companies, 0, version, signal, 'Groups', slice);
  else {
    groups = await readList('ageing', companies, 0, null, signal, 'Groups', slice);
    version = groups.version;
    if (version !== null) coverage = await readList('ageing', companies, 0, version, signal, 'Coverage', slice);
  }
  if ((coverage.version !== null && coverage.version !== version) || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Commitment Ageing coverage and groups did not share one version.'), { code: 'VersionChanged' });
  }
  return { version, coverage, groups };
}

function isConflict(error) { return isVersionChangedFailure(error); }
function valueText(value) {
  if (value === null) return 'Not available';
  if (value === undefined) return 'Not returned';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function firstPage(rows, singular, plural) {
  return rows.length ? `${rows.length} ${rows.length === 1 ? singular : plural} currently loaded; not a total.`
    : 'No rows currently loaded; absence does not establish zero.';
}

const PINNED_KEY = 'jod-pinned-reports';
const PINNED_LIMIT = 20;
const CARD_INFO = {
  counts: { name: 'PO counts' },
  commitment: { name: 'Open Commitment' },
  ageing: { name: 'Commitment Ageing' },
  lifecycle: { name: 'Lifecycle statuses' },
};

function readPinned(id) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? '[]');
    return Array.isArray(parsed) && parsed.includes(id);
  } catch {
    return false;
  }
}

function togglePinned(id) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? '[]');
    const current = Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
    const next = current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id].slice(-PINNED_LIMIT);
    window.localStorage.setItem(PINNED_KEY, JSON.stringify(next));
    return next.includes(id);
  } catch {
    return null;
  }
}

function openScopePicker() {
  if (typeof document === 'undefined') return;
  const trigger = document.querySelector('.scope-summary, .scope-prompt');
  if (trigger instanceof HTMLElement) trigger.click();
}

function blockingCardError(state) {
  if (!state.error) return null;
  if (state.error.kind === 'export' && state.data) return null;
  return state.error;
}

function serviceOverview(states) {
  const per = KEYS.map((key) => {
    const state = states[key];
    const failure = blockingCardError(state);
    if (state?.loading) return { key, status: 'loading', ready: false };
    if (failure) {
      if (isConflict(failure.error)) return { key, status: 'version-changed', ready: false };
      if (isUnpublishedFailure(failure.error)) return { key, status: 'unpublished', ready: false };
      return { key, status: 'failed', ready: false };
    }
    if (!state?.data) return { key, status: 'unavailable', ready: false };
    if (state.data.version === null || state.data.version === undefined) {
      return { key, status: 'unavailable', ready: false };
    }
    return { key, status: 'ready', ready: true };
  });
  const counts = { loading: 0, ready: 0, unpublished: 0, 'version-changed': 0, failed: 0, unavailable: 0 };
  for (const item of per) counts[item.status] += 1;
  const anyLoading = counts.loading > 0;
  const reporting = counts.ready;
  let state = 'ready';
  if (anyLoading) state = 'loading';
  else if (reporting === KEYS.length) state = 'ready';
  else if (reporting > 0) state = 'partial';
  else if (counts.failed > 0) state = 'failed';
  else if (counts['version-changed'] > 0) state = 'version-changed';
  else if (counts.unpublished > 0) state = 'unpublished';
  else state = 'unavailable';
  return {
    state, reporting, total: KEYS.length, settled: !anyLoading, loading: anyLoading, counts, per,
  };
}

function cardCoverageState(key, state) {
  const failure = blockingCardError(state);
  if (state.loading) return { state: 'loading', stateLabel: 'Checking' };
  if (failure) {
    if (isConflict(failure.error)) {
      return { state: 'error', stateLabel: 'Version changed', detail: 'Refresh the report to load the latest service version.' };
    }
    if (isUnpublishedFailure(failure.error)) {
      return { state: 'unpublished', stateLabel: 'Not published', detail: 'This has not been published for this selection; no rows are available.' };
    }
    return { state: 'error', stateLabel: 'Failed', detail: `${failureMessageFor(failure.error, key)}` };
  }
  if (!state.data) return { state: 'missing', stateLabel: 'Unavailable' };
  if (state.data.version === null || state.data.version === undefined) {
    return { state: 'missing', stateLabel: 'No rows or version returned', detail: 'Empty results do not establish zero; publication status is unknown.' };
  }
  const detail = key === 'ageing'
    ? `${state.data.coverage.rows.length} coverage rows and ${state.data.groups.rows.length} age groups loaded; first page bounded to ${PAGE_SIZE} rows.`
    : `${state.data.rows.length} rows loaded; first page bounded to ${PAGE_SIZE} rows.`;
  return { state: 'ready', stateLabel: `Published · version ${state.data.version}`, detail };
}

function loadedRowSummary(states) {
  return KEYS.map((key) => {
    const state = states[key];
    const name = CARD_INFO[key].name;
    if (state.loading) return `${name}: loading`;
    if (state.error && !state.data) return `${name}: unavailable`;
    if (!state.data) return `${name}: unavailable`;
    if (key === 'ageing') {
      return `${name}: ${state.data.coverage.rows.length} coverage ${state.data.coverage.rows.length === 1 ? 'row' : 'rows'}, ${state.data.groups.rows.length} ${state.data.groups.rows.length === 1 ? 'age group' : 'age groups'}`;
    }
    const count = state.data.rows.length;
    return `${name}: ${count} ${count === 1 ? 'row' : 'rows'}`;
  }).join(' · ');
}

// Distinct company codes present in the rows each card has loaded. This is
// deliberately separate from the settled service count (n of 4); it is a
// count of loaded rows only and never claims a population total.
function distinctCoveredCompanies(states) {
  const covered = new Set();
  const add = (rows) => {
    for (const row of Array.isArray(rows) ? rows : []) {
      const code = row && typeof row.company_code === 'string' ? row.company_code.trim() : '';
      if (code) covered.add(code);
    }
  };
  for (const key of KEYS) {
    const state = states[key];
    if (!state?.data || state.loading) continue;
    if (key === 'ageing') {
      add(state.data.coverage?.rows);
      add(state.data.groups?.rows);
    } else {
      add(state.data.rows);
    }
  }
  return covered.size;
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

// Shared rows tables for the datasets that are plain row tables. Ageing groups
// keep their expandable facts and PO ageing drill-down link in their own table.
const COMPANY_FILTER_FIELDS = [{
  key: 'company_code',
  label: 'Company',
  test: (value) => /^[A-Za-z0-9]{1,4}$/.test(value),
  predicate: (value) => `company_code eq ${odataLiteral(value)}`,
}];

function companyFilters(slice) {
  return sanitizeFilters({ company_code: slice?.company_code }, COMPANY_FILTER_FIELDS);
}

function textColumn(key, label, extra = {}) {
  return { key, label, render: (row) => valueText(row[key]), ...extra };
}

const dateColumn = (key, label) => textColumn(key, label, { render: (row) => valueText(datedText(row[key])) });
// A list the server sends as text, such as ["PO"], is written as a list (AUD-53).
const listValue = (value) => (value === null || value === undefined ? valueText(value) : listText(value));
const listColumn = (key, label) => textColumn(key, label, { render: (row) => listValue(row[key]) });

const ROW_TABLES = {
  counts: {
    service: 'odata/v4/po-counts/',
    entity: 'Companies',
    ariaLabel: 'Company count rows',
    tableLabel: 'PO count coverage by company',
    loadingMessage: 'Loading PO count rows…',
    tieBreakers: ['company_code', 'date_from', 'date_to'],
    sort: {
      defaultField: 'po_headers',
      fieldTypes: { po_headers: 'count', po_lines: 'count' },
    },
    rowKey: (row) => `${row.company_code}|${row.date_from}|${row.date_to}`,
    columns: [
      textColumn('company_code', 'Company',),
      dateColumn('date_from', 'Service coverage from'),
      dateColumn('date_to', 'Service coverage through'),
      textColumn('po_headers', 'Distinct eligible PO documents', { amount: true, render: (row) => <ReportNumber value={row.po_headers === null || row.po_headers === undefined ? null : String(row.po_headers)} role="count" company={row.company_code} label="Distinct eligible PO documents" /> }),
      textColumn('po_lines', 'Eligible PO lines', { amount: true, render: (row) => <ReportNumber value={row.po_lines === null || row.po_lines === undefined ? null : String(row.po_lines)} role="count" company={row.company_code} label="Eligible PO lines" /> }),
    ],
  },
  commitment: {
    service: 'odata/v4/open-commitment/',
    entity: 'Groups',
    ariaLabel: 'Commitment group rows',
    tableLabel: 'Open Commitment groups by company and currency',
    loadingMessage: 'Loading open commitment rows…',
    tieBreakers: ['company_code', 'basis', 'currency', 'category'],
    sort: {
      defaultField: 'open_commitment',
      fieldTypes: { open_commitment: 'amount', line_count: 'count' },
    },
    rowKey: (row) => `${row.company_code}|${row.category}|${row.basis}|${row.currency}`,
    columns: [
      textColumn('company_code', 'Company',),
      textColumn('category', 'Category',),
      textColumn('basis', 'Basis',),
      textColumn('currency', 'Currency',),
      textColumn('open_commitment', 'Exact open commitment', { amount: true, typed: { role: 'amount', isoField: 'currency', companyField: 'company_code', basisField: 'basis' } }),
      textColumn('line_count', 'Lines', { amount: true, render: (row) => <ReportNumber value={row.line_count === null || row.line_count === undefined ? null : String(row.line_count)} role="count" company={row.company_code} label="Lines" /> }),
    ],
  },
  ageingCoverage: {
    service: AGEING.service,
    entity: 'Coverage',
    ariaLabel: 'Ageing coverage rows',
    tableLabel: 'Commitment Ageing coverage',
    loadingMessage: 'Loading ageing coverage rows…',
    tieBreakers: ['company_code'],
    sort: {
      defaultField: 'business_date',
      fieldTypes: {
        business_date: 'date',
        max_lookback_days: 'count',
        included_lines: 'count',
        lines_outside_window: 'count',
      },
    },
    rowKey: (row) => row.company_code,
    columns: [
      textColumn('company_code', 'Company',),
      dateColumn('business_date', 'Business date'),
      textColumn('time_zone', 'Time zone'),
      textColumn('metric_revision', 'Revision'),
      textColumn('max_lookback_days', 'Look-back days', { amount: true, render: (row) => <ReportNumber value={row.max_lookback_days === null || row.max_lookback_days === undefined ? null : String(row.max_lookback_days)} role="count" company={row.company_code} label="Look-back days" /> }),
      listColumn('categories', 'Categories'),
      listColumn('included_states', 'Included states'),
      textColumn('included_lines', 'Included lines', { amount: true, render: (row) => <ReportNumber value={row.included_lines === null || row.included_lines === undefined ? null : String(row.included_lines)} role="count" company={row.company_code} label="Included lines" /> }),
      textColumn('lines_outside_window', 'Outside-window lines', { amount: true, render: (row) => <ReportNumber value={row.lines_outside_window === null || row.lines_outside_window === undefined ? null : String(row.lines_outside_window)} role="count" company={row.company_code} label="Outside-window lines" /> }),
      textColumn('lines_truncated', 'Line list truncated'),
    ],
  },
  lifecycle: {
    service: 'odata/v4/lifecycle/',
    entity: 'Statuses',
    ariaLabel: 'Lifecycle status rows',
    tableLabel: 'Independent Lifecycle status groups',
    loadingMessage: 'Loading lifecycle status rows…',
    tieBreakers: ['company_code', 'group_kind', 'category', 'dimension', 'status', 'currency'],
    sort: {
      defaultField: 'line_count',
      fieldTypes: { line_count: 'count', document_net: 'amount' },
    },
    rowKey: (row) => `${row.company_code}|${row.group_kind}|${row.category}|${row.dimension}|${row.status}|${row.currency}`,
    columns: [
      textColumn('company_code', 'Company',),
      textColumn('group_kind', 'Group'),
      textColumn('category', 'Origin / category', {
        render: (row) => `${row.group_kind === 'PAYMENT' ? 'Origin' : 'Category'}: ${valueText(row.category)}`,
      }),
      textColumn('dimension', 'Dimension'),
      textColumn('status', 'Status'),
      textColumn('currency', 'Currency',),
      textColumn('line_count', 'Count and unit', {
        amount: true,
        render: (row) => {
          const count = typedCount(row.line_count, { company: row.company_code });
          const shown = count.ok ? count.display : count.stateWord;
          const unit = row.group_kind === 'PAYMENT'
            ? (String(row.line_count) === '1' ? 'invoice' : 'invoices')
            : (String(row.line_count) === '1' ? 'line' : 'lines');
          return `${shown} ${unit}`;
        },
      }),
      textColumn('document_net', 'Exact document net', { amount: true, typed: { role: 'amount', isoField: 'currency', companyField: 'company_code' } }),
    ],
  },
};

const ROW_SORTS = Object.fromEntries(Object.entries(ROW_TABLES).map(([name, table]) => [name, {
  allowed: table.columns.map(({ key }) => key),
  tieBreakers: table.tieBreakers,
  defaultField: table.sort.defaultField,
  defaultDirection: 'desc',
  fieldTypes: table.sort.fieldTypes,
  labels: Object.fromEntries(table.columns.map(({ key, label }) => [key, label])),
}]));

function DatasetRows({ name, companies, version, slice, paged, blocked = false, sort, onSortChange, onRefresh, onShowAllRows, basePredicates }) {
  const table = ROW_TABLES[name];
  return <ReportRows
    ariaLabel={table.ariaLabel}
    heading=""
    tableLabel={table.tableLabel}
    tableClassName="plain-table po-overview-rows-table"
    columns={table.columns}
    rowKey={table.rowKey}
    service={table.service}
    entity={table.entity}
    params={[['companies', companies], ['expected_version', version]]}
    filters={companyFilters(slice)}
    basePredicates={basePredicates}
    filterFields={COMPANY_FILTER_FIELDS}
    sortSpec={ROW_SORTS[name]}
    sort={sort}
    onSortChange={onSortChange}
    paged={paged}
    blocked={blocked}
    blockedMessage="No rows were returned. Publication status and measures are unknown; an empty result does not mean zero."
    emptyMessage="No rows were returned. Publication status and measures are unknown; an empty result does not mean zero."
    loadingMessage={table.loadingMessage}
    onRefresh={onRefresh}
    onShowAllRows={paged ? undefined : onShowAllRows}
  />;
}

function groupLabel(row) {
  return `${row.company_code} ${row.basis} ${row.currency} ${row.category} ${row.bucket}`;
}

function groupKeyFor(row, version) {
  return encodeGroupKey({
    measure: 'commitment-ageing',
    company_code: textOfKey(row.company_code),
    basis: textOfKey(row.basis),
    currency: textOfKey(row.currency),
    category: textOfKey(row.category),
    bucket: textOfKey(row.bucket),
    version: Number.isSafeInteger(row.version) ? row.version : version,
  });
}

function textOfKey(value) {
  return value === null || value === undefined ? '' : String(value);
}

function parseSignedUnits(value) {
  const match = /^(-?)([0-9]+)(?:[.]([0-9]{1,6}))?$/.exec(String(value));
  if (!match) return null;
  const magnitude = BigInt(match[2]) * 1000000n + BigInt((match[3] ?? '').padEnd(6, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}

function sortedAgeGroups(rows, version, sort) {
  const entries = rows.map((row) => ({ row, key: groupKeyFor(row, version) }));
  if (sort === 'open_commitment') {
    entries.sort((a, b) => {
      const left = parseSignedUnits(a.row.open_commitment);
      const right = parseSignedUnits(b.row.open_commitment);
      if (left !== null && right !== null && left !== right) return left > right ? -1 : 1;
      if (left === null || right === null) {
        const leftText = textOfKey(a.row.open_commitment);
        const rightText = textOfKey(b.row.open_commitment);
        if (leftText !== rightText) return leftText > rightText ? -1 : 1;
      }
      const fields = ['company_code', 'basis', 'currency', 'category', 'bucket'];
      for (const field of fields) {
        const aText = textOfKey(a.row[field]);
        const bText = textOfKey(b.row[field]);
        if (aText < bText) return -1;
        if (aText > bText) return 1;
      }
      return 0;
    });
  } else if (sort === 'bucket') {
    entries.sort((a, b) => {
      const fields = ['bucket', 'company_code', 'basis', 'currency', 'category'];
      for (const field of fields) {
        const left = textOfKey(a.row[field]);
        const right = textOfKey(b.row[field]);
        if (left < right) return -1;
        if (left > right) return 1;
      }
      return 0;
    });
  }
  return entries;
}

function AgeingGroups({ rows, version, expandedGroup, onToggle, onView, sort, onSort, page, onPage, canView = true }) {
  const entries = sortedAgeGroups(rows, version, sort);
  const total = entries.length;
  const pageCount = Math.max(1, Math.ceil(total / AGE_PAGE_SIZE));
  const currentPage = Math.min(Math.max(0, page), pageCount - 1);
  const shown = entries.slice(currentPage * AGE_PAGE_SIZE, currentPage * AGE_PAGE_SIZE + AGE_PAGE_SIZE);
  if (!total) return <></>;
  return <>
    <div className="po-overview-age-tools">
      <label className="po-overview-age-sort">Sort age groups{' '}
        <select value={sort} onChange={(event) => onSort(event.target.value)} data-focus-id="po-age-sort">
          <option value="open_commitment">Open commitment: highest first</option>
          <option value="service">Service order</option>
          <option value="bucket">Age bucket</option>
        </select>
      </label>
      {total > AGE_PAGE_SIZE && (
        <div className="po-overview-age-pages" role="group" aria-label="Age group pages">
          <button type="button" disabled={currentPage === 0} onClick={() => onPage(currentPage - 1)}
            data-focus-id="po-age-page-prev">Previous page</button>
          <span>Page {currentPage + 1} of {pageCount}</span>
          <button type="button" disabled={currentPage >= pageCount - 1} onClick={() => onPage(currentPage + 1)}
            data-focus-id="po-age-page-next">Next page</button>
        </div>
      )}
    </div>
    <div className="po-overview-table-wrap" role="region" aria-label="Commitment Ageing groups" tabIndex="0" onKeyDown={scrollTable}>
      <table className="po-overview-table po-overview-age-table">
        <caption className="visually-hidden">Open commitment by company, basis, currency, category and age bucket, with group actions</caption>
        <thead><tr>
          <th scope="col">Group</th><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Category</th><th scope="col">Age bucket</th><th scope="col">Exact open commitment</th>
          <th scope="col">Lines</th><th scope="col">Actions</th>
        </tr></thead>
        <tbody>{shown.map(({ row, key }) => {
          const label = groupLabel(row);
          const expanded = key !== null && expandedGroup === key;
          const factsId = expanded ? `age-group-facts-${key}` : undefined;
          return <Fragment key={key ?? label}>
            <tr>
              <td><button type="button" className="po-overview-age-expand" aria-expanded={expanded}
                aria-controls={factsId} aria-label={`${expanded ? 'Collapse' : 'Expand'} group ${label}`}
                data-focus-id={key ? `po-age-toggle:${key}` : undefined}
                onClick={() => key && onToggle(key)}>{expanded ? 'Collapse' : 'Expand'}</button></td>
              <td>{valueText(row.company_code)}</td><td>{valueText(row.basis)}</td><td>{valueText(row.currency)}</td>
              <td>{valueText(row.category)}</td><td>{valueText(row.bucket)}</td>
              <td className="po-overview-number"><ReportNumber value={row.open_commitment === null || row.open_commitment === undefined ? null : String(row.open_commitment)} role="amount" iso={row.currency} company={row.company_code} basis={row.basis} label="Exact open commitment" /></td>
              <td className="po-overview-number"><ReportNumber value={row.lines === null || row.lines === undefined ? null : String(row.lines)} role="count" company={row.company_code} label="Lines" /></td>
              <td>{key ? (canView ? <button type="button" className="po-overview-age-view"
                aria-label={`View those POs for ${label}`}
                data-focus-id={`po-age-view:${key}`}
                onClick={(event) => onView(row, key, event)}>View those POs</button>
                : <span className="po-overview-hint">Line detail not available in Group EUR yet</span>)
                : <span className="po-overview-hint">Group identity unavailable</span>}</td>
            </tr>
            {expanded && <tr className="po-overview-age-facts-row">
              <td colSpan={AGE_COLUMN_COUNT} id={factsId}>
                <div className="po-overview-age-facts">
                  <p>
                    <strong>Group facts:</strong>{' '}
                    <ReportNumber value={row.lines === null || row.lines === undefined ? null : String(row.lines)} role="count" company={row.company_code} label="Lines" />
                    {' '}{String(row.lines) === '1' ? 'line' : 'lines'} in age bucket {valueText(row.bucket)}; open commitment{' '}
                    <ReportNumber value={row.open_commitment === null || row.open_commitment === undefined ? null : String(row.open_commitment)} role="amount" iso={row.currency} company={row.company_code} basis={row.basis} label="Open commitment" />
                    {' '}on {valueText(row.basis)} basis.
                  </p>
                  <p>{canView
                    ? 'Detail shows the matching published line list for this company. PO item text, supplier, quantities and invoice/receipt history are not published in this mart.'
                    : 'Line detail for this ageing group is not available in Group EUR yet because the published line list holds only document and company currency amounts. Choose Company currency to open those lines.'}</p>
                </div>
              </td>
            </tr>}
          </Fragment>;
        })}</tbody>
      </table>
    </div>
  </>;
}

function AgeingLinesTable({ rows, total, truncated, page, pageSize, disabled, onPage, company = null }) {
  const safeTotal = Number.isFinite(total) && total >= 0 ? total : rows.length;
  const pageCount = Math.max(1, Math.ceil(safeTotal / pageSize));
  const currentPage = Math.min(Math.max(0, page), pageCount - 1);
  const start = safeTotal === 0 ? 0 : currentPage * pageSize + 1;
  const end = Math.min(safeTotal, (currentPage + 1) * pageSize);
  if (!rows.length && safeTotal === 0) return <p role="status" className="po-overview-status">No matching published lines were returned for this group. Absence is not shown as zero; the published line list may be capped.</p>;
  return <>
    <p className="po-overview-hint">Document and line keys appear in this table body only and are never put in the URL.</p>
    <div className="po-overview-age-tools">
      <p role="status" className="po-overview-hint">Showing {start}–{end} of {safeTotal} lines</p>
      <div className="po-overview-age-pages" role="group" aria-label="Ageing line pages">
        <button type="button" disabled={disabled || currentPage === 0} onClick={() => onPage(currentPage - 1)}>Previous page</button>
        <span>Page {currentPage + 1} of {pageCount}</span>
        <button type="button" disabled={disabled || currentPage >= pageCount - 1} onClick={() => onPage(currentPage + 1)}>Next page</button>
      </div>
    </div>
    {truncated && <p className="po-overview-hint">The published line list for this company is capped; lines beyond the capped published list are not included in this total.</p>}
    {rows.length ? <div className="po-overview-table-wrap" role="region" aria-label="Ageing line list" tabIndex="0" onKeyDown={scrollTable}>
      <table className="po-overview-table">
        <caption className="visually-hidden">Published commitment-ageing lines matching this group, with exact open document and local amounts</caption>
        <thead><tr>
          <th scope="col">Document</th><th scope="col">Line</th><th scope="col">Document date</th><th scope="col">Age days</th>
          <th scope="col">Open document</th><th scope="col">Document currency</th><th scope="col">Open local</th><th scope="col">Local currency</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.document_key}|${row.line_key}`}>
          <td>{valueText(row.document_key)}</td><td>{valueText(row.line_key)}</td><td>{valueText(datedText(row.document_date))}</td>
          <td className="po-overview-number">{valueText(row.age_days)}</td>
          <td className="po-overview-number"><ReportNumber value={row.open_document === null || row.open_document === undefined ? null : String(row.open_document)} role="amount" iso={row.currency_document} company={company ?? undefined} basis="DOCUMENT" label="Open document" /></td><td>{valueText(row.currency_document)}</td>
          <td className="po-overview-number"><ReportNumber value={row.open_local === null || row.open_local === undefined ? null : String(row.open_local)} role="amount" iso={row.currency_local} company={company ?? undefined} basis="LOCAL" label="Open local" /></td><td>{valueText(row.currency_local)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p role="status" className="po-overview-status">No lines are on page {currentPage + 1}; use Previous page or refresh the lines.</p>}
  </>;
}

function countInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function countBarStyle(value, max) {
  const count = countInteger(value);
  if (count === null || max === 0n || count === 0n) return { width: '0%', minWidth: '0px' };
  const width = Number((count * 100000000000000n) / max) / 1000000000000;
  return { width: `${width}%`, minWidth: '1px' };
}

function CountBars({ rows, version, more, companies, onSlice, sliceCompany }) {
  const chartRows = rows.slice(0, CHART_PREVIEW_SIZE);
  const measures = [
    { key: 'po_headers', label: 'Distinct eligible PO documents', singular: 'document', plural: 'documents' },
    { key: 'po_lines', label: 'Eligible PO lines', singular: 'line', plural: 'lines' },
  ];
  return <figure className="po-count-chart" aria-labelledby="po-count-chart-title">
    <figcaption id="po-count-chart-title"><strong>PO Counts company comparison</strong>
      <span>Applied company scope: {companies} · {version === null ? 'service version unknown' : `service version ${version}`}</span>
    </figcaption>
    <p className="po-overview-hint">Chart preview shows the first {chartRows.length} of {rows.length} company rows currently loaded in service order; the table below is the shared rows table, sorted and paged on the server, and shows one page at a time. {more
      ? `A full ${PAGE_SIZE}-row page was returned; whether another page exists is unknown until requested.`
      : 'The service has not indicated another page; values remain limited to rows returned.'} PO documents and PO lines are separate counts, not additive. Dashboard dates are not applied; service coverage dates remain in the Service coverage columns.</p>
    <p className="po-overview-hint">Each measure uses its own relative scale. A 1px minimum mark distinguishes positive counts from zero; exact values are shown beside the bars and in the table. Counts are integer values and are never formatted as money.</p>
    {onSlice && <p className="po-overview-hint">Activate a company to filter every service on the server by that company on the Rows tab. Counts here match the PO counts report for the same company scope and service version: distinct eligible headers beside eligible lines, with a PO containing several items counted once.</p>}
    {rows.length ? <div className="po-count-chart-grid">{measures.map(({ key, label, singular, plural }) => {
      const known = chartRows.map((row) => countInteger(row[key])).filter((value) => value !== null);
      const max = known.reduce((highest, value) => value > highest ? value : highest, 0n);
      return <section className="po-count-chart-measure" aria-label={`${label} chart`} key={key}>
        <h3>{label}</h3>
        <ol>{chartRows.map((row) => {
          const count = typedCount(row[key], { company: row.company_code, label });
          const countLabel = count.ok ? count.display : count.stateWord;
          const shown = row[key] === null || row[key] === undefined ? countLabel : `${countLabel} ${String(row[key]) === '1' ? singular : plural}`;
          const company = <span className="po-count-chart-company">{row.company_code}{' '}</span>;
          const value = <span className="po-count-chart-value">{shown}</span>;
          const ariaLabel = `${row.company_code} ${shown}, ${label}, ${count.ok ? count.ariaLabel : count.stateWord}, filter rows by company ${row.company_code}`;
          return <li key={`${row.company_code}|${row.date_from}|${row.date_to}`}>
            {onSlice ? (
              <button type="button" className="po-count-chart-slice" aria-label={ariaLabel} aria-pressed={sliceCompany === row.company_code} title={ariaLabel}
                onClick={() => onSlice(row.company_code)}>{company}{value}</button>
            ) : <>{company}{value}</>}
            <span className="po-count-chart-track" aria-hidden="true"><span style={countBarStyle(row[key], max)} /></span>
          </li>;
        })}</ol>
      </section>;
    })}</div> : <p role="status" className="po-overview-status">No company rows returned. Chart values remain unknown; absence does not establish zero.</p>}
  </figure>;
}

function ExportButtons({ name, keyName, companies, version, generationRef, onFailure }) {
  const exporting = useExportRun();
  const source = keyName === 'ageing' ? AGEING : LISTS[keyName];
  const choices = keyName === 'ageing'
    ? ['Coverage', 'Groups'].map((entity) => ({ entity, label: entity, datasetLabel: `Commitment Ageing ${entity}` }))
    : [{ entity: source.entity, label: name, datasetLabel: name }];
  async function download(entity, format) {
    const started = generationRef.current[keyName];
    try {
      const functionName = keyName === 'ageing' ? `export${entity}` : source.export;
      const response = await request(`${source.service}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current[keyName] !== started) return;
      const blob = await response.blob();
      if (generationRef.current[keyName] !== started) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `jod_po-overview-${keyName}-${entity.toLowerCase()}_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      onFailure(keyName, error, started, 'export');
    }
  }
  return <div className="po-overview-exports">
    {choices.map(({ entity, label, datasetLabel }) => <div className="po-overview-export-kind" role="group" aria-label={`Export ${datasetLabel}`} key={entity}>
      <span>{label}</span>{['csv', 'xlsx'].map((format) => <button type="button" key={format}
        aria-label={`Export ${datasetLabel} ${format === 'csv' ? 'CSV' : 'Excel'}`} disabled={exporting.running([entity, format])} onClick={() => exporting.run([entity, format], () => download(entity, format))}>{format === 'csv' ? 'CSV' : 'Excel'}</button>)}
    </div>)}
    {exporting.status}
  </div>;
}

function More({ name, disabled, loading, onClick }) {
  return <button className="po-overview-more" type="button" disabled={disabled} onClick={onClick}>{loading ? `Loading ${name.toLowerCase()}…` : `More ${name.toLowerCase()}`}</button>;
}

function HowCalculated({ lines }) {
  return <details className="po-overview-details po-overview-calc">
    <summary>How this is calculated</summary>
    <ul className="po-overview-calc-list">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
  </details>;
}

function EmptyNote({ slice }) {
  return <p role="status" className="po-overview-empty">
    {slice
      ? 'No matching rows for the company filter. Clear the slice filter to see the full scope; the dashboard date range does not narrow these rows.'
      : 'No matching rows were returned for this scope. This can mean no publication exists for these companies or no eligible rows matched; it is not shown as zero. The dashboard date range does not narrow these rows; change the company scope to widen them.'}
  </p>;
}

function Card({ name, title, level = 2, note, asOf, calculation, state, retry, preview, rowCounts, slice, children }) {
  const conflict = state.error && isConflict(state.error.error);
  const unpublished = isUnpublishedFailure(state.error?.error);
  const Heading = level === 3 ? 'h3' : 'h2';
  const asOfText = typeof asOf === 'function' ? asOf(state) : asOf;
  const data = state.data && !state.loading ? state.data : null;
  // Found by an export or a later page: the values are already gone.
  const withdrawn = unpublished && state.error.kind !== 'load';
  const exportFailure = state.error?.kind === 'export' && !withdrawn;
  const failure = state.error && !exportFailure && !withdrawn
    ? panelStateForFailure(state.error.error, {
      subject: name,
      versionMessage: 'This service version changed. Its previous values and exports are withheld.',
      fallback: `${failureMessageFor(state.error.error, name)} `,
      retryLabel: conflict || unpublished ? 'Refresh report' : 'Retry report',
    })
    : null;
  return <section className="po-overview-card" aria-label={name}>
    <div className="po-overview-card-head">
      <Heading>{title ?? name}</Heading>
      {note && <p>{note}</p>}
      {asOfText && <p className="po-overview-asof">{asOfText}</p>}
    </div>
    {calculation && <HowCalculated lines={calculation} />}
    {state.loading && <ReportStatePanel state="loading" skeleton="panel" />}
    {failure && <ReportStatePanel
      state={failure.state}
      title={failure.title}
      reason={failure.reason}
      onRetry={retry}
      retryLabel={failure.retryLabel}
      skeleton="panel"
    />}
    {withdrawn && <p role="alert" className="po-overview-error">
      The publication is no longer available. Previous values and exports are withheld.{' '}
      <button type="button" onClick={retry}>Refresh report</button>
    </p>}
    {exportFailure && state.error && <p role="alert" className="po-overview-error">
      Export failed: {safeServiceMessage(state.error.error, 'the export failed')}. Current rows remain displayed.{' '}
      <button type="button" onClick={retry}>Retry report</button>
    </p>}
    {data && <>
      {children(data)}
      {rowCounts && rowCounts(data) === 0 && <EmptyNote slice={slice} />}
      <p className="po-overview-version">{data.version === null
        ? 'No row version returned. Publication status, zero values, and version-pinned exports are unknown.'
        : `Service version ${data.version} · first page bounded to ${PAGE_SIZE} rows`}</p>
      <p className="po-overview-preview">{preview(data)}</p>
    </>}
  </section>;
}

function Export({ name, keyName, companies, version, generationRef, onFailure }) {
  return version !== null && <ExportButtons name={name} keyName={keyName} companies={companies}
    version={version} generationRef={generationRef} onFailure={onFailure} />;
}

function OverviewExports({ states, companies, generationRef, onFailure, extra }) {
  const datasets = [
    { keyName: 'counts', label: 'PO count coverage' },
    { keyName: 'commitment', label: 'Open Commitment groups' },
    { keyName: 'ageing', label: 'Commitment Ageing' },
    { keyName: 'lifecycle', label: 'Lifecycle status groups' },
  ];
  return (
    <details className="report-frame-export-menu po-overview-export-menu">
      <summary className="btn primary sm">Export</summary>
      <div className="po-overview-export-menu-body panel">
        <p className="po-overview-hint">Each export covers the full applied company scope and is pinned to the version its service shows. Rows filters, sort and slice do not change exports. {EXPORT_LIMIT_TEXT}</p>
        {datasets.map(({ keyName, label }) => {
          const state = states[keyName];
          const version = state.data?.version;
          if (version === null || version === undefined) {
            return (
              <p className="po-overview-hint" key={keyName}>
                {label}: {state.loading ? 'loading…' : 'no version returned; version-pinned export unavailable.'}
              </p>
            );
          }
          return (
            <div className="po-overview-export-menu-row" key={keyName}>
              <span>{label} · version {version}</span>
              <ExportButtons name={label} keyName={keyName} companies={companies}
                version={version} generationRef={generationRef} onFailure={onFailure} />
            </div>
          );
        })}
        {extra}
      </div>
    </details>
  );
}

function ageingAsOf(state) {
  if (state.loading) return 'As of: loading…';
  if (state.error || !state.data) return 'As of: —';
  const dates = [...new Set((state.data.coverage?.rows ?? []).map((row) => row.business_date).filter(Boolean))];
  if (!dates.length) return 'As of: no business date returned';
  return `As of ${datedText(dates.join(', '))} (workspace business date${dates.length > 1 ? 's' : ''})`;
}

function countsCoverage(state) {
  if (state.loading) return 'Service coverage: loading publication coverage dates…';
  if (state.error || !state.data) return 'Service coverage: — (no as-of date is returned)';
  const rows = state.data.rows ?? [];
  const ranges = [...new Set(rows
    .filter((row) => row.date_from || row.date_to)
    .map((row) => `${datedText(row.date_from ?? 'not returned')} to ${datedText(row.date_to ?? 'not returned')}`))];
  if (!ranges.length) return 'Service coverage: no coverage dates returned (no as-of date is returned)';
  const shown = ranges.slice(0, 3).join('; ');
  const extra = ranges.length > 3 ? `; plus ${ranges.length - 3} more coverage ranges in the table` : '';
  return `Service coverage: ${shown}${extra} (publication coverage dates, not an as-of date)`;
}

function FrontDoorHeadline({ states }) {
  const commitment = states.commitment;
  const rows = commitment.data?.rows ?? [];
  const conflict = commitment.error && isConflict(commitment.error.error);
  const unpublished = isUnpublishedFailure(commitment.error?.error);
  return <div className="po-frontdoor-answer" aria-label="PO Overview answer">
    <div className="txt po-frontdoor-answer-item">
      <span className="cap">Ordered value (Committed)</span>
      <span className="po-frontdoor-answer-note">Ordered value is reported on the Committed report in the same scope, at its own version.</span>
      <a className="po-overview-link" href="#/report/committed">Open the Committed report</a>
    </div>
    <div className="txt po-frontdoor-answer-item">
      <span className="cap">Remaining PO value (Open Commitment)</span>
      {commitment.loading && <span className="cap">Checking open commitment…</span>}
      {!commitment.loading && commitment.error && <span className="cap">{unpublished
        ? 'Open commitment is not published for this scope.'
        : conflict ? 'Open commitment version changed; refresh to see remaining value.'
          : 'Open commitment could not be loaded; remaining value is unknown.'}</span>}
      {!commitment.loading && !commitment.error && commitment.data && rows.length === 0
        && <span className="cap">No matching rows returned; remaining value is unknown, not zero.</span>}
      {!commitment.loading && !commitment.error && commitment.data && rows.length > 0 && <>
        <ul className="po-frontdoor-values">
          {rows.slice(0, 4).map((row) => <li key={`${row.company_code}|${row.category}|${row.basis}|${row.currency}`}>
            <span className="big"><ReportNumber value={row.open_commitment === null || row.open_commitment === undefined ? null : String(row.open_commitment)} role="amount" iso={row.currency} company={row.company_code} basis={row.basis} label="Open commitment" /></span>
            <span className="cap">{row.company_code} · {row.category} · {row.basis} basis · {typedCount(row.line_count).ok ? typedCount(row.line_count).display : typedCount(row.line_count).stateWord} lines</span>
          </li>)}
        </ul>
        {rows.length > 4 && <span className="cap">Showing the first 4 of {rows.length} returned groups; exact values are in the Open Commitment table below.</span>}
        <span className="cap">As of: latest published snapshot (no as-of date is returned by the service). Amounts are never added across currencies or bases.</span>
      </>}
      <a className="po-overview-link" href="#/report/open-commitment">Open the Open Commitment report</a>
    </div>
  </div>;
}

function AppliedScope({ companies, dashboardDates, scopeText, currency }) {
  const origin = useDataOrigin('po-counts', 'open-commitment', 'commitment-ageing', 'lifecycle');
  return (
    <section className="po-overview-applied-scope panel" aria-label="Applied scope">
      <p className="po-overview-synthetic">{originText(origin, 'Synthetic service outputs · source mappings unverified · not reconciled or certified to SAP.', 'Source mappings unverified · not reconciled or certified to SAP.')}</p>
      <p>{scopeText} Selected dashboard dates: {dashboardDates}. Each service has its own independent version; versions are not compared as one shared snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>No dataset on this page is filtered by posting date. If a section has no matching rows, narrowing or widening the dashboard date range will not change it; change the company scope instead. On the linked Committed and Received reports, widen the date range there.</p>
      {currency}
      <p>Activate a company in the PO counts chart to filter every service on the server by that company. Exports cover the full company scope above.</p>
    </section>
  );
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, numberPreferences, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('po-counts', 'open-commitment', 'commitment-ageing', 'lifecycle');
  const initialRoute = parsedRoute(routeSlice);
  const initialTab = routeTab === 'rows' || routeTab === 'exports' ? routeTab : 'overview';
  const [pinned, setPinned] = useState(() => readPinned('po-overview'));
  const [states, setStates] = useState(INITIAL);
  // Whether the order statuses can be shown in EUR, held to the version on the lifecycle card. Query options of an
  // entity read are not quoted.
  const lifecycleVersion = states.lifecycle.data?.version ?? null;
  // With no version to hold to, say why once the card has settled.
  const lifecycleError = states.lifecycle.error?.error;
  let unasked = null;
  if (!states.lifecycle.loading && lifecycleVersion === null) {
    unasked = lifecycleError && !isUnpublishedFailure(lifecycleError) ? lifecycleError : EUR_NOTHING_PUBLISHED;
  }
  const eur = useEurProbe(lifecycleVersion === null ? null : `${LIFECYCLE_SERVICE}StatusesEur?companies=${encodeURIComponent(view.companies)}`
    + `&expected_version=${encodeURIComponent(lifecycleVersion)}&$select=version,rate_type&$top=1`, unasked);
  useEffect(() => { eur.forget(); }, [groupEur]);
  const [sorts, setSorts] = useState(() => Object.fromEntries(Object.keys(ROW_TABLES)
    .map((name) => [name, normalizeSort(null, ROW_SORTS[name])])));
  const [reload, setReload] = useState(0);
  // A version that changed under an EUR export withholds the EUR order statuses until the report is refreshed.
  const [eurStale, setEurStale] = useState(null);
  const eurVersionChanged = eurStale !== null && eurStale === states.lifecycle.data;
  const [tab, setTab] = useState(initialTab);
  const [slice, setSlice] = useState(() => (initialRoute.company
    ? { company_code: initialRoute.company, label: `Company ${initialRoute.company}` }
    : null));
  const [ageGroupRaw, setAgeGroupRaw] = useState(() => initialRoute.ageGroup);
  const [expandedGroup, setExpandedGroup] = useState(null);
  const [ageSort, setAgeSort] = useState('open_commitment');
  const [agePage, setAgePage] = useState(0);
  const [detail, setDetail] = useState({ key: null, group: null, page: 0, dataPage: 0, loading: false, data: null, error: null });
  const [detailPage, setDetailPage] = useState(0);
  const [detailReload, setDetailReload] = useState(0);
  const controllers = useRef({});
  const generations = useRef(Object.fromEntries(KEYS.map((key) => [key, 0])));
  const detailController = useRef(null);
  const detailHeadingRef = useRef(null);
  const lastRouteRef = useRef({ tab: initialTab, company: initialRoute.company, ageGroup: initialRoute.ageGroup });
  const pendingRestoreRef = useRef(null);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const setOne = (key, change) => setStates((current) => ({ ...current, [key]: typeof change === 'function' ? change(current[key]) : { ...current[key], ...change } }));

  function applySavedListState(saved) {
    setSlice((current) => {
      if (!saved.filters) return current === null ? current : null;
      if (current?.company_code === saved.filters.company_code) return current;
      return { ...saved.filters };
    });
    setTab(saved.tab);
    setExpandedGroup(saved.expandedGroup);
    setAgeSort(saved.sort);
    setAgePage(saved.page);
    pendingRestoreRef.current = { scroll: saved.scroll, focusTarget: saved.focusTarget };
  }

  function restoreListState() {
    const saved = readListState(view);
    if (saved) applySavedListState(saved);
  }

  function updateRouteState(nextTab, company, ageGroup) {
    const normalizedTab = nextTab === 'rows' || nextTab === 'exports' ? nextTab : 'overview';
    lastRouteRef.current = { tab: normalizedTab, company: company ?? null, ageGroup: ageGroup ?? null };
    onRouteState?.({ tab: normalizedTab === 'overview' ? null : normalizedTab, slice: sliceText(company, ageGroup) });
    return normalizedTab;
  }

  // The hash slice/tab are the route state: direct links, browser Back and
  // Forward update the list or the ageing detail view, and Back to the list
  // restores the list state saved before opening a group.
  useEffect(() => {
    const nextTab = routeTab === 'rows' || routeTab === 'exports' ? routeTab : 'overview';
    const next = parsedRoute(routeSlice);
    const previous = lastRouteRef.current;
    if (previous.tab === nextTab && previous.company === next.company && previous.ageGroup === next.ageGroup) return;
    lastRouteRef.current = { tab: nextTab, company: next.company, ageGroup: next.ageGroup };
    setTab(nextTab);
    setSlice((current) => {
      if (!next.company) return current === null ? current : null;
      if (current?.company_code === next.company) return current;
      return { company_code: next.company, label: `Company ${next.company}` };
    });
    setAgeGroupRaw(next.ageGroup);
    setDetailPage(0);
    if (previous.ageGroup !== null && next.ageGroup === null) restoreListState();
  }, [routeTab, routeSlice]);

  // A new company slice starts its local ageing table at page 1 with no
  // expanded group carried over from the previous slice.
  const sliceCompany = slice?.company_code ?? null;
  useEffect(() => {
    setExpandedGroup(null);
    setAgePage(0);
  }, [sliceCompany]);

  // One group detail page fetch, pinned to the group key's version. A 409 keeps
  // the last-good lines on screen and never silently switches to newer numbers.
  useEffect(() => {
    if (!ageGroupRaw || groupEur) {
      detailController.current?.abort();
      setDetail({ key: null, group: null, page: 0, dataPage: 0, loading: false, data: null, error: null });
      return undefined;
    }
    const decoded = decodeGroupKey(ageGroupRaw);
    if (!decoded) {
      detailController.current?.abort();
      setDetail({ key: ageGroupRaw, group: ageGroupRaw, page: detailPage, dataPage: 0, loading: false, data: null, error: { kind: 'invalid' } });
      return undefined;
    }
    const controller = new AbortController();
    detailController.current?.abort();
    detailController.current = controller;
    const group = ageGroupRaw;
    const page = detailPage;
    const key = `${group}|${page}`;
    setDetail((previous) => ({
      key,
      group,
      page,
      dataPage: previous.group === group ? previous.dataPage : 0,
      loading: true,
      data: previous.group === group ? previous.data : null,
      error: null,
    }));
    const skip = page * DETAIL_PAGE_SIZE;
    const url = `${PO_AGEING_SERVICE}detail(companies=${text(view.companies)},group=${text(group)},expected_version=${decoded.version},skip=${skip},top=${DETAIL_PAGE_SIZE})`;
    fetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const code = body.error?.code;
        const conflict = response.status === 409 || code === 'VersionChanged';
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code, conflict,
        });
      }
      let body;
      try {
        body = await response.json();
      } catch (error) {
        if (error?.name === 'ApiError') throw error;
        throw Object.assign(new Error('the service returned an unexpected response instead of JSON'), {
          status: response.status, kind: 'malformed',
        });
      }
      if (controller.signal.aborted || detailController.current !== controller) return;
      setDetail({ key, group, page, dataPage: page, loading: false, data: body, error: null });
    }).catch((error) => {
      if (controller.signal.aborted || detailController.current !== controller) return;
      if (error?.name === 'AbortError') return;
      const failureKind = classifyServiceFailure(error);
      const kind = error.conflict || failureKind === 'version-changed' ? 'conflict'
        : failureKind === 'not-found' ? 'missing' : 'error';
      setDetail((previous) => ({
        key,
        group,
        page,
        dataPage: previous.group === group ? previous.dataPage : 0,
        loading: false,
        data: previous.group === group ? previous.data : null,
        error: { kind, message: safeServiceMessage(error, 'the ageing lines could not be loaded') },
      }));
    });
    return () => { controller.abort(); };
  }, [ageGroupRaw, view.companies, detailReload, detailPage, groupEur]);

  useEffect(() => {
    if (!ageGroupRaw || groupEur) return undefined;
    const frame = requestAnimationFrame(() => detailHeadingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [ageGroupRaw, groupEur]);

  // Company-currency ageing lines have no Group EUR view yet: leave an open ageing detail when EUR is chosen.
  useEffect(() => {
    if (!groupEur || ageGroupRaw === null) return;
    setAgeGroupRaw(null);
    setDetailPage(0);
    setDetail({ key: null, group: null, page: 0, dataPage: 0, loading: false, data: null, error: null });
    onRouteState?.({ tab: tab === 'overview' ? null : tab, slice: sliceText(slice?.company_code ?? null, null) });
  }, [groupEur]);

  // After returning to the list, restore the saved scroll position and focus
  // target once the list rows (including the shared ageing coverage table) are
  // on screen, so a late table load above the target cannot shift the scroll.
  useEffect(() => {
    if (ageGroupRaw !== null) return undefined;
    const pending = pendingRestoreRef.current;
    if (!pending || states.ageing.loading || !states.ageing.data) return undefined;
    const coverageRows = states.ageing.data.coverage.rows.length;
    const coverage = ROW_TABLES.ageingCoverage;
    const coverageReady = () => {
      const section = document.querySelector(`.report-rows[aria-label="${coverage.ariaLabel}"]`);
      if (!section) return false;
      if (section.querySelector('[role="alert"]')) return true;
      if (coverageRows > 0) return Boolean(section.querySelector('tbody tr'));
      return !section.textContent.includes(coverage.loadingMessage);
    };
    let cancelled = false;
    let attempts = 0;
    let frame = 0;
    const apply = () => {
      if (cancelled) return;
      if (!coverageReady() && attempts < 120) {
        attempts += 1;
        frame = requestAnimationFrame(apply);
        return;
      }
      const found = focusByTarget(pending.focusTarget);
      if (!found && attempts < 120) {
        attempts += 1;
        frame = requestAnimationFrame(apply);
        return;
      }
      try { window.scrollTo(0, pending.scroll ?? 0); } catch { /* window scroll unavailable */ }
      pendingRestoreRef.current = null;
    };
    frame = requestAnimationFrame(apply);
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [ageGroupRaw, states.ageing.loading, states.ageing.data, expandedGroup, ageSort, agePage]);

  useEffect(() => {
    let active = true;
    Object.values(controllers.current).forEach((controller) => controller?.abort());
    const activeControllers = Object.fromEntries(KEYS.map((key) => {
      generations.current[key] += 1;
      return [key, new AbortController()];
    }));
    controllers.current = activeControllers;
    setStates(INITIAL());
    const load = async (key, task) => {
      const controller = activeControllers[key];
      try {
        const data = await task(controller.signal);
        if (active && !controller.signal.aborted) setOne(key, { loading: false, data, error: null });
      } catch (error) {
        if (active && !controller.signal.aborted) setOne(key, { loading: false, data: null, error: { error, kind: 'load' } });
      }
    };
    load('counts', (signal) => readList('counts', view.companies, 0, null, signal, undefined, slice));
    load('commitment', (signal) => readList('commitment', view.companies, 0, null, signal, undefined, slice));
    load('ageing', (signal) => readAgeing(view.companies, signal, slice));
    load('lifecycle', (signal) => readList('lifecycle', view.companies, 0, null, signal, undefined, slice));
    return () => {
      active = false;
      KEYS.forEach((key) => { generations.current[key] += 1; activeControllers[key].abort(); });
    };
  }, [view, reload, slice]);

  function fail(key, error, started, kind) {
    if (started !== generations.current[key]) return;
    if (isConflict(error) || isUnpublishedFailure(error)) {
      generations.current[key] += 1;
      controllers.current[key]?.abort();
      setOne(key, { loading: false, loadingMore: null, data: null, error: { error, kind: isConflict(error) ? 'conflict' : kind } });
    } else setOne(key, (state) => ({ ...state, loadingMore: null, error: { error, kind } }));
  }

  async function loadMore(key, entity) {
    const state = states[key]; const data = state.data; const controller = controllers.current[key];
    if (!data || data.version === null || state.loadingMore || !controller || controller.signal.aborted) return;
    const rows = key === 'ageing' ? data[entity.toLowerCase()].rows : data.rows;
    const more = key === 'ageing' ? data[entity.toLowerCase()].more : data.more;
    if (!more) return;
    const started = generations.current[key];
    setOne(key, { loadingMore: entity, error: null });
    try {
      const next = await readList(key, view.companies, rows.length, data.version, controller.signal, entity, slice);
      if (!controller.signal.aborted && started === generations.current[key]) setOne(key, (current) => {
        if (!current.data || current.data.version !== next.version) return current;
        if (key !== 'ageing') return { ...current, data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more }, loadingMore: null };
        const slot = entity.toLowerCase();
        return { ...current, data: { ...current.data, [slot]: { rows: [...current.data[slot].rows, ...next.rows], more: next.more } }, loadingMore: null };
      });
    } catch (error) { if (!controller.signal.aborted) fail(key, error, started, 'page'); }
    finally { if (!controller.signal.aborted && started === generations.current[key]) setOne(key, { loadingMore: null }); }
  }

  function retry() {
    KEYS.forEach((key) => { generations.current[key] += 1; controllers.current[key]?.abort(); });
    setReload((value) => value + 1);
  }

  function refreshAfterVersionChanged() {
    setEurStale(null);
    eur.reload();
    retry();
  }

  function applySlice(companyCode) {
    setSlice({ company_code: companyCode, label: `Company ${companyCode}` });
    setTab('rows');
    setAgeGroupRaw(null);
    updateRouteState('rows', companyCode, null);
  }

  function onSliceChange(next) {
    setSlice(next);
    updateRouteState(tab, next?.company_code ?? null, null);
  }

  function changeTab(next) {
    const normalizedTab = next === 'rows' || next === 'exports' ? next : 'overview';
    setTab(normalizedTab);
    updateRouteState(normalizedTab, slice?.company_code ?? null, ageGroupRaw);
  }

  function openGroup(row, key, event) {
    if (groupEur) return;
    const focusTarget = event?.currentTarget?.getAttribute?.('data-focus-id') ?? null;
    writeListState(view, {
      filters: slice ? { company_code: slice.company_code, label: slice.label } : null,
      tab,
      expandedGroup,
      sort: ageSort,
      page: agePage,
      scroll: typeof window !== 'undefined' ? window.scrollY : 0,
      focusTarget,
    });
    const companyCode = slice?.company_code ?? null;
    setAgeGroupRaw(key);
    setDetailPage(0);
    setDetail({ key: `${key}|0`, group: key, page: 0, dataPage: 0, loading: true, data: null, error: null });
    lastRouteRef.current = { tab, company: companyCode, ageGroup: key };
    onRouteState?.({ tab: tab === 'overview' ? null : tab, slice: sliceText(companyCode, key) });
  }

  function backToList() {
    const saved = readListState(view);
    const nextTab = saved?.tab ?? tab;
    const companyCode = saved?.filters?.company_code ?? slice?.company_code ?? null;
    lastRouteRef.current = { tab: nextTab, company: companyCode, ageGroup: null };
    setAgeGroupRaw(null);
    setDetailPage(0);
    setDetail({ key: null, group: null, page: 0, dataPage: 0, loading: false, data: null, error: null });
    if (saved) applySavedListState(saved);
    onRouteState?.({ tab: nextTab === 'overview' ? null : nextTab, slice: sliceText(companyCode, null) });
  }

  const makeMore = (key, entity, data, slot) => data.version !== null && data[slot].more && <More name={entity} loading={states[key].loadingMore === entity} disabled={!!states[key].loadingMore} onClick={() => loadMore(key, entity)} />;
  const scopeText = 'The dashboard date range is not applied to these date-free services.';
  const paged = tab === 'rows';
  const rowsFor = (name, version, basePredicates) => <DatasetRows
    name={name}
    basePredicates={basePredicates}
    companies={view.companies}
    version={version}
    slice={slice}
    paged={paged}
    blocked={version === null}
    sort={sorts[name]}
    onSortChange={(next) => setSorts((current) => ({
      ...current,
      [name]: normalizeSort(next, ROW_SORTS[name]),
    }))}
    onRefresh={retry}
    onShowAllRows={() => changeTab('rows')}
  />;

  const countsContent = (data) => rowsFor('counts', data.version);
  const commitmentContent = (data) => rowsFor('commitment', data.version);
  const ageingContent = (data) => <>
    <p className="po-overview-hint">Outside-window lines may be older or future-dated. Amounts and counts remain separate by company, basis, currency, category, and bucket. Each group can open its matching published PO lines; the line list is the published per-company line list, not the full PO line record.</p>
    {groupEur && <p className="po-overview-hint" role="note">Line detail for an ageing group is not available in Group EUR yet because the published line list holds only document and company currency amounts. Choose Company currency to open those lines.</p>}
    <h3>Snapshot coverage</h3>
    {rowsFor('ageingCoverage', data.version)}
    <h3>Open commitment by age bucket</h3>
    {data.groups.rows.length === 0
      ? <p role="status" className="po-overview-status">No rows were returned. Publication status and measures are unknown; an empty result does not mean zero.</p>
      : <AgeingGroups rows={data.groups.rows} version={data.version} expandedGroup={expandedGroup}
        onToggle={setExpandedGroup} onView={openGroup} sort={ageSort}
        onSort={(next) => { setAgeSort(next); setAgePage(0); }} page={agePage} onPage={setAgePage}
        canView={!groupEur} />}
    {makeMore('ageing', 'Groups', data, 'groups')}
  </>;
  const eurVersionNotice = groupEur && eurVersionChanged ? (
    <ReportStatePanel state="error" title="Version changed"
      reason="The publication version changed while exporting. Previous figures are withheld. Refresh the report before exporting again."
      onRetry={refreshAfterVersionChanged} retryLabel="Refresh report" />
  ) : null;
  const lifecycleContent = (data) => (!groupEur ? rowsFor('lifecycle', data.version) : <>
    {eurVersionChanged ? eurVersionNotice : (
      <OrderStatusesEur eur={eur} companies={view.companies} version={data.version} filters={companyFilters(slice)}
        filterFields={COMPANY_FILTER_FIELDS} paged={paged} preferences={numberPreferences} onRefresh={refreshAfterVersionChanged}
        onVersionChanged={() => setEurStale(states.lifecycle.data)}
        onShowAllRows={() => changeTab('rows')} />
    )}
    <h3>Payment statuses, document currency</h3>
    {rowsFor('lifecycle', data.version, PAYMENT_ONLY)}
  </>);
  const eurExport = groupEur && !eurVersionChanged && eur.ready && eur.rateType && lifecycleVersion !== null
    ? <OrderStatusesEurExport eur={eur} companies={view.companies} version={lifecycleVersion}
      onVersionChanged={() => setEurStale(states.lifecycle.data)} /> : null;
  const otherCurrencies = groupEur ? ' Company and document currency here; not in EUR on this page yet.' : '';

  const orderedSection = (
    <section className="po-overview-card po-overview-link-card" aria-label="Ordered value">
      <div className="po-overview-card-head">
        <h2>Ordered value</h2>
        <p>{DEFINITIONS.committed}</p>
      </div>
      <HowCalculated lines={CALC.ordered} />
      <p className="po-overview-link-note">Ordered value (Committed) is reported in its own report for this scope and at its own version. It is not loaded on this page.</p>
      <p className="po-overview-link-note">If the Committed report shows no matching rows, widen the date range there and check the company scope.</p>
      <a className="po-overview-link" href="#/report/committed">Open the Committed report</a>
    </section>
  );

  const receiptSection = (
    <section className="po-overview-card po-overview-link-card" aria-label="Receipt activity">
      <div className="po-overview-card-head">
        <h2>Receipt activity</h2>
        <p>{DEFINITIONS.received}</p>
      </div>
      <HowCalculated lines={CALC.receipt} />
      <p className="po-overview-link-note">Receipt activity is reported on the Received report for this scope and at its own version. This page does not load receipt rows.</p>
      <p className="po-overview-link-note">If the Received report shows no matching rows, widen the date range there and check the company scope.</p>
      <a className="po-overview-link" href="#/report/received">Open the Received report</a>
    </section>
  );

  const countsCard = <Card name="PO count coverage" title="PO counts"
    note="Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate. This page shows the company counts only; supplier counts are on the PO counts report, and the header count is distinct documents in the eligible line population, not stand-alone purchase order header rows."
    asOf={countsCoverage} calculation={CALC.counts} state={states.counts} retry={retry}
    preview={(data) => firstPage(data.rows, 'company row', 'company rows')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => countsContent(data)}
  </Card>;

  const commitmentCard = <Card name="Open Commitment" title="Open commitment groups" level={3}
    note={`Exact returned open commitment groups by company, category, basis and currency. No total is added across currencies or bases. This is the current published snapshot position: the service returns no as-of date and the dashboard dates do not apply. Line-level open commitment detail is not published, so no line drill is offered.${otherCurrencies}`}
    asOf="As of: latest published snapshot (no as-of date is returned by the service)."
    calculation={CALC.commitment} state={states.commitment} retry={retry}
    preview={(data) => firstPage(data.rows, 'commitment group', 'commitment groups')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => commitmentContent(data)}
  </Card>;

  const ageingCard = <Card name="Age of open POs" title="Age of open POs" level={3}
    note={`${DEFINITIONS.commitmentAgeing} Age is measured from the PO document date, not the promised delivery date. Each group opens its matching published PO lines from the per-company line list. Unknown or other buckets stay visible and sort last; in-window bucket amounts tie to Open Commitment on the same company, basis and currency.${otherCurrencies}${groupEur ? ' Line detail for an ageing group is not available in Group EUR yet because the published line list holds only document and company currency amounts.' : ''}`}
    asOf={ageingAsOf} calculation={CALC.ageing} state={states.ageing} retry={retry}
    preview={(data) => `Coverage: ${firstPage(data.coverage.rows, 'company row', 'company rows')} Groups: ${firstPage(data.groups.rows, 'age group', 'age groups')}`}
    rowCounts={(data) => data.coverage.rows.length + data.groups.rows.length} slice={slice}>
    {(data) => ageingContent(data)}
  </Card>;

  const lifecycleCard = <Card name="Lifecycle statuses" title="Lifecycle"
    note={`Delivery, invoice, and payment groups are independent statuses, not a stage funnel. ${groupEur
      ? 'Order statuses are in group currency EUR, converted by the server; payment statuses stay in document currency.'
      : 'Values remain in returned document currency.'}`}
    asOf="As of: latest published snapshot (no as-of date is returned by the service)."
    calculation={CALC.lifecycle} state={states.lifecycle} retry={retry}
    preview={(data) => firstPage(data.rows, 'status group', 'status groups')}
    rowCounts={(data) => data.rows.length} slice={slice}>
    {(data) => lifecycleContent(data)}
  </Card>;

  const remainingSection = (
    <section className="po-overview-section po-overview-remaining" aria-label="Remaining PO value">
      <header className="po-overview-section-head">
        <h2>Remaining PO value</h2>
        <p>{DEFINITIONS.openCommitment}</p>
        <p className="po-overview-hint">Shown as Open Commitment groups, with Age of open POs as its breakdown. The dashboard date range and posting-date filter do not apply, and the supporting PO lines are not available yet.</p>
      </header>
      <div className="po-overview-remaining-cards">
        {commitmentCard}
        {ageingCard}
      </div>
    </section>
  );

  const overview = (
    <>
      {orderedSection}
      {remainingSection}
      {countsCard}
      {receiptSection}
      {lifecycleCard}
      <section className="po-overview-unavailable" aria-label="Coming later and not on this page">
        <h2>Coming later and not on this page</h2>
        <p>These planned measures are upcoming and are not inferred from sampled rows:</p>
        <p>Received events are available separately; only a Received / partial-delivery overview summary is unavailable here.</p>
        <ul>{['Ordered summary', 'Received / partial-delivery overview summary', 'GR/IR', 'Invoice not paid', 'After-the-fact POs'].map((item) => <li key={item}><span>{item}</span> <span className="po-overview-upcoming">Upcoming</span></li>)}</ul>
      </section>
    </>
  );
  const rowsPanel = (
    <div className="po-overview-rows-grid">
      {countsCard}
      {remainingSection}
      {lifecycleCard}
    </div>
  );
  const exportsPanel = (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="po-overview-exports-note">Exports cover the company scope in the scope bar above and keep each service at the version its card shows. Rows filters, sort and slice do not change any export. For each service, {EXPORT_LIMIT_TEXT}</p>
      {eurVersionNotice}
      <div className="po-overview-grid">
        {exportSection({ name: 'PO count coverage', exportName: 'PO count coverage', keyName: 'counts' })}
        {exportSection({ name: 'Open Commitment groups', exportName: 'Open Commitment groups', keyName: 'commitment' })}
        {exportSection({ name: 'Commitment Ageing', exportName: 'Commitment Ageing', keyName: 'ageing' })}
        {exportSection({ name: 'Lifecycle status groups', exportName: 'Lifecycle status groups', keyName: 'lifecycle' })}
        {eurExport}
      </div>
    </section>
  );

  function exportSection({ name, exportName, keyName }) {
    const state = states[keyName];
    const conflict = state.error && isConflict(state.error.error);
    const unpublished = isUnpublishedFailure(state.error?.error);
    // Found by an export or a later page: the values are already gone.
    const withdrawn = unpublished && state.error.kind !== 'load';
    const exportFailure = state.error?.kind === 'export' && !withdrawn;
    const failure = state.error && !exportFailure && !withdrawn
      ? panelStateForFailure(state.error.error, {
        subject: name,
        versionMessage: 'This service version changed. Its previous values and exports are withheld.',
        fallback: `${failureMessageFor(state.error.error, name)} `,
        retryLabel: conflict || unpublished ? 'Refresh report' : 'Retry report',
      })
      : null;
    return (
      <section className="po-overview-card po-overview-export-section" aria-label={`${name} exports`}>
        <div className="po-overview-card-head"><h3>{name} exports</h3></div>
        {state.loading && <ReportStatePanel state="loading" skeleton="panel" />}
        {failure && <ReportStatePanel
          state={failure.state}
          title={failure.title}
          reason={failure.reason}
          onRetry={retry}
          retryLabel={failure.retryLabel}
          skeleton="panel"
        />}
        {withdrawn && <p role="alert" className="po-overview-error">
          The publication is no longer available. Previous values and exports are withheld.{' '}
          <button type="button" onClick={retry}>Refresh report</button>
        </p>}
        {exportFailure && state.error && <p role="alert" className="po-overview-error">
          Export failed: {safeServiceMessage(state.error.error, 'the export failed')}. Current rows remain displayed.{' '}
          <button type="button" onClick={retry}>Retry report</button>
        </p>}
        {state.data && !state.loading && <>
          <p className="po-overview-version">{state.data.version === null
            ? 'No version was returned for this service, so no version-pinned export is available until rows are returned under a known version.'
            : `Service version ${state.data.version}`}</p>
          <Export name={exportName} keyName={keyName} companies={view.companies} version={state.data.version} generationRef={generations} onFailure={fail} />
        </>}
      </section>
    );
  }

  function renderDetail() {
    const data = detail.data;
    const coverage = data?.coverage ?? null;
    const conflict = detail.error?.kind === 'conflict';
    const missing = detail.error?.kind === 'missing' || detail.error?.kind === 'invalid';
    return (
      <section className="po-overview po-overview-detail" aria-label="PO ageing detail">
        <div className="po-overview-detail-head">
          <div>
            <p className="eyebrow">Procurement / PO Overview / Age of open POs</p>
            <h2 ref={detailHeadingRef} tabIndex={-1}>{data
              ? `Ageing lines for ${valueText(data.company_code)} · ${valueText(data.basis)} · ${valueText(data.currency)} · ${valueText(data.category)} · ${valueText(data.bucket)}`
              : 'Ageing lines'}</h2>
          </div>
          <button type="button" className="po-overview-back" onClick={backToList} data-focus-id="po-ageing-back">Back to list</button>
        </div>
        {detail.loading && <p role="status" className="po-overview-status">Loading ageing lines…</p>}
        {conflict && <p role="alert" className="po-overview-error">A newer snapshot is available - refresh{' '}
          <button type="button" onClick={backToList}>Refresh list</button></p>}
        {missing && <p role="alert" className="po-overview-error">This ageing group is not available for the selected company scope.</p>}
        {detail.error && !conflict && !missing && <p role="alert" className="po-overview-error">Ageing lines could not be loaded.{' '}
          <button type="button" onClick={() => setDetailReload((value) => value + 1)}>Retry detail</button></p>}
        {data && <>
          <section className="po-overview-card" aria-label="Group facts">
            <div className="po-overview-card-head"><h3>Group facts</h3></div>
            <dl className="po-overview-detail-facts">
              <div><dt>Company</dt><dd>{valueText(data.company_code)}{data.company_name ? ` · ${valueText(data.company_name)}` : ''}</dd></div>
              <div><dt>Basis</dt><dd>{valueText(data.basis)}</dd></div>
              <div><dt>Currency</dt><dd>{valueText(data.currency)}</dd></div>
              <div><dt>Category</dt><dd>{valueText(data.category)}</dd></div>
              <div><dt>Age bucket</dt><dd>{valueText(data.bucket)}</dd></div>
              <div><dt>Open commitment</dt><dd>{valueText(data.open_commitment)} {valueText(data.currency)}</dd></div>
              <div><dt>Lines in group</dt><dd>{valueText(data.lines)}</dd></div>
              <div><dt>Version</dt><dd>{valueText(data.version)}</dd></div>
              <div><dt>As of</dt><dd>{valueText(datedText(data.as_of))}</dd></div>
            </dl>
            <button type="button" className="po-overview-more" onClick={() => setDetailReload((value) => value + 1)}
              disabled={detail.loading}>Refresh lines</button>
          </section>
          <section className="po-overview-card" aria-label="Snapshot coverage">
            <div className="po-overview-card-head"><h3>Snapshot coverage</h3></div>
            {coverage ? <dl className="po-overview-detail-facts">
              <div><dt>Business date</dt><dd>{valueText(datedText(coverage.business_date))}</dd></div>
              <div><dt>Time zone</dt><dd>{valueText(coverage.time_zone)}</dd></div>
              <div><dt>Metric revision</dt><dd>{valueText(coverage.metric_revision)}</dd></div>
              <div><dt>Look-back days</dt><dd>{valueText(coverage.max_lookback_days)}</dd></div>
              <div><dt>Categories</dt><dd>{listValue(coverage.categories)}</dd></div>
              <div><dt>Included states</dt><dd>{listValue(coverage.included_states)}</dd></div>
              <div><dt>Included lines</dt><dd>{valueText(coverage.included_lines)}</dd></div>
              <div><dt>Outside-window lines</dt><dd>{valueText(coverage.lines_outside_window)}</dd></div>
              <div><dt>Line list truncated</dt><dd>{coverage.lines_truncated ? 'Yes' : 'No'}</dd></div>
            </dl> : <p role="status" className="po-overview-status">No coverage was returned for this group; publication state is unknown.</p>}
            {coverage?.lines_truncated && <p className="po-overview-hint">The published line list for this company is capped; lines beyond the sorted prefix are not available in this detail.</p>}
            <p className="po-overview-hint">Shows the published commitment-ageing line list only. PO item text, supplier, quantities and invoice/receipt history are not published in this data.</p>
          </section>
          <section className="po-overview-card" aria-label="Matching PO ageing lines">
            <div className="po-overview-card-head"><h3>Matching PO ageing lines</h3></div>
            <AgeingLinesTable
              rows={data.rows ?? []}
              total={data.total_lines ?? (data.rows ?? []).length}
              truncated={data.truncated ?? coverage?.lines_truncated ?? false}
              page={detail.dataPage}
              pageSize={DETAIL_PAGE_SIZE}
              disabled={detail.loading || Boolean(detail.error)}
              onPage={setDetailPage}
              company={data.company_code}
            />
          </section>
        </>}
      </section>
    );
  }
  const overviewStatus = serviceOverview(states);
  const companiesCovered = distinctCoveredCompanies(states);
  const coverageInfo = {
    reporting: overviewStatus.reporting,
    total: overviewStatus.total,
    note: `${PO_OVERVIEW_NOTES.calculation.asOf} Each service publishes independently; reporting counts cards with a returned service version, not companies. Settled services: ${overviewStatus.reporting} of ${overviewStatus.total}. Companies covered: ${companiesCovered} distinct ${companiesCovered === 1 ? 'company' : 'companies'} with returned rows in the loaded cards (not a population total, and distinct from the settled service count). Empty or failed cards are not shown as complete, and dashboard dates are not applied.`,
    items: KEYS.map((key) => {
      const info = cardCoverageState(key, states[key]);
      return {
        code: CARD_INFO[key].name,
        state: info.state,
        stateLabel: info.stateLabel,
        detail: info.detail,
      };
    }),
  };
  const overviewMessage = overviewStatus.state === 'loading'
    ? 'Checking four independent services; each card below shows its own version and state.'
    : overviewStatus.state === 'ready'
      ? 'Four independent services; each card below shows its own version and state.'
      : overviewStatus.state === 'partial'
        ? `Some services need attention: ${overviewStatus.reporting} of ${overviewStatus.total} cards have a returned service version. Each card keeps its own version and state.`
        : overviewStatus.state === 'failed'
          ? 'One or more independent services failed to load. Each card keeps its own version and state.'
          : overviewStatus.state === 'version-changed'
            ? 'One or more independent services changed version; refresh required. Each card keeps its own version and state.'
            : overviewStatus.state === 'unpublished'
              ? 'One or more independent services are not published for this selection. Each card keeps its own version and state.'
              : 'No service version was returned; publication status and measures are unknown. Each card keeps its own state.';
  const frameServiceState = overviewStatus.state === 'failed'
    ? 'error'
    : overviewStatus.state === 'unavailable' ? 'partial' : overviewStatus.state;
  const overviewStatusLabel = (() => {
    const { counts } = overviewStatus;
    const others = [];
    if (counts.unpublished > 0) others.push(`${counts.unpublished} not published`);
    if (counts['version-changed'] > 0) others.push(`${counts['version-changed']} version changed`);
    if (counts.failed > 0) others.push(`${counts.failed} failed`);
    if (counts.unavailable > 0) others.push(`${counts.unavailable} unavailable`);
    if (overviewStatus.state === 'loading') return 'Checking services…';
    if (overviewStatus.state === 'ready') return 'Ready: all four services published under known versions.';
    if (overviewStatus.state === 'partial') {
      return `Partial: ${overviewStatus.reporting} of ${overviewStatus.total} published under known versions${others.length ? `; ${others.join(', ')}` : ''}.`;
    }
    if (overviewStatus.state === 'failed') return `Failed: ${others.join(', ')}. None of the four services is available.`;
    if (overviewStatus.state === 'version-changed') return 'Version changed: refresh to reload the services. None of the four services is available.';
    if (overviewStatus.state === 'unpublished') return `Not published: ${others.join(', ')}.`;
    return `Unavailable: ${others.join(', ') || 'no service returned a known version'}.`;
  })();
  const countsState = states.counts;
  const countsChartNode = countsState.data && !countsState.loading ? (
    <CountBars rows={countsState.data.rows} version={countsState.data.version} more={countsState.data.more}
      companies={companies} onSlice={applySlice} sliceCompany={slice?.company_code} />
  ) : (
    <section className="report-chart panel po-overview-chart-state" aria-label="PO counts chart">
      <h2>PO counts by company</h2>
      <p role={countsState.error ? undefined : 'status'}>{countsState.error
        ? 'The PO counts chart is unavailable while its service reports a problem. The card below keeps its own state.'
        : 'Checking the PO counts chart…'}</p>
    </section>
  );
  const overviewFigure = (
    <figure className="po-overview-figure" aria-label="PO Overview figure">
      <p className="eyebrow">Four independent services</p>
      <p className="po-overview-figure-caption">Settled services (n / 4)</p>
      {overviewStatus.state === 'loading' ? (
        <p className="po-overview-figure-value po-overview-figure-checking" role="status" data-service-state="loading">Checking services…</p>
      ) : (
        <p className="po-overview-figure-value" data-service-state={overviewStatus.state}>{overviewStatus.reporting} / {overviewStatus.total}</p>
      )}
      <p className="po-overview-figure-companies" data-companies-covered={companiesCovered}>Companies covered: <strong>{companiesCovered}</strong> {companiesCovered === 1 ? 'company' : 'companies'} with returned rows in the loaded cards (not a population total; separate from settled services).</p>
      <p className="po-overview-figure-state" role="status" data-service-state={overviewStatus.state}>{overviewStatusLabel}</p>
      <p>
        {overviewStatus.state === 'loading'
          ? 'Waiting for all four service checks to settle. Values are not shown as zero while checking.'
          : 'Each service keeps its own version, date basis, error and export state; no shared snapshot or cross-currency total is formed.'}
      </p>
      <dl className="po-overview-figure-facts">
        {KEYS.map((key) => {
          const state = states[key];
          const failure = blockingCardError(state);
          let value = 'Unavailable';
          if (state.loading) value = 'Checking…';
          else if (failure && isConflict(failure.error)) value = 'Version changed';
          else if (isUnpublishedFailure(failure?.error)) value = 'Not published';
          else if (failure) value = 'Failed';
          else if (!state.data) value = 'Unavailable';
          else if (state.data.version === null || state.data.version === undefined) value = 'No rows or version returned';
          else value = `Version ${state.data.version}`;
          return <div key={key}><dt>{CARD_INFO[key].name}</dt><dd>{value}</dd></div>;
        })}
      </dl>
    </figure>
  );
  if (ageGroupRaw !== null && !groupEur) {
    return <div className="po-overview-page"><style>{styles}</style>{renderDetail()}</div>;
  }

  return (
    <div className="po-overview-page">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        ariaLabel="PO Overview"
        reportTitle="PO Overview"
        backLabel="Back to Procurement"
        backHref="#/area/procurement"
        pinned={pinned}
        onTogglePin={() => setPinned((current) => {
          const next = togglePinned('po-overview');
          return next === null ? !current : next;
        })}
        definition={PO_OVERVIEW_NOTES.definition}
        definitionDetails={[
          { label: 'Services', text: 'PO counts, Open Commitment, Commitment Ageing and Lifecycle; each keeps its own live version and no cross-service snapshot is claimed.' },
          { label: 'Currency basis', text: `Document and company local currency stay separate per company. ${eur.ready
            ? 'Order statuses can also be shown in group currency EUR, converted by the server; amounts are never converted or combined in the browser.'
            : 'Group EUR is unavailable: no approved server-side conversion contract exists, and amounts are never converted or combined in the browser.'}` },
        ]}
        availableFilters={['company_code']}
        calculation={calculationLines(PO_OVERVIEW_NOTES)}
        dateSemantics="none"
        from={view.from}
        to={view.to}
        serviceState={frameServiceState}
        serviceMessage={overviewMessage}
        companyLabel={companies}
        onOpenCompanyPicker={openScopePicker}
        periodControl={<><span className="tag report-frame-period">All dates · not applied</span><span className="tag report-frame-basis-tag">{groupEur ? 'Order statuses in EUR; other cards in their own currencies' : 'Document & company currency separate'}</span></>}
        question="Where are orders getting stuck?"
        explanation="Read PO counts, open commitments, commitment ageing and lifecycle statuses from four independent services. Each publishes at its own version and date basis; no figure is summed across services, currencies or bases."
        coverage={coverageInfo}
        scopeBar={<AppliedScope companies={companies} dashboardDates={dashboardDates} scopeText={scopeText} currency={eur.ready || groupEur ? (
          <div className="eur-scope">
            <p>Order statuses can be shown in group currency EUR. The other cards keep their own currencies.</p>
            <EurSwitch value={groupEur ? 'eur' : 'document'} available={eur.ready} allowCompany={false} allowDocument
              reason={eur.loading ? 'Checking whether EUR is available' : eurReason(eur.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
            {groupEur && eur.error && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange?.(false)}>Show document currency</button>
            )}
          </div>
        ) : <p>Group EUR is unavailable: no approved server-side conversion contract exists, and amounts are never converted or combined across companies or currencies.</p>} />}
        headline={<FrontDoorHeadline states={states} />}
        tab={tab}
        onTabChange={changeTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="po-overview-slice-note">Rows in every service are filtered on the server by company. Exports cover the full company scope at each service version.</span>
        ) : null}
        chart={countsChartNode}
        figure={overviewFigure}
        resultCount={<span className="muted">Loaded rows by service: {loadedRowSummary(states)}</span>}
        exportAction={<OverviewExports states={states} companies={view.companies} generationRef={generations} onFailure={fail} extra={eurExport} />}
        explore={[
          { key: 'commitment-ageing', label: 'Commitment Ageing', description: 'Which commitments have been open the longest?', href: '#/report/commitment-ageing' },
          { key: 'received', label: 'Received', description: 'What was received and when?', href: '#/report/received' },
          { key: 'po-counts', label: 'PO counts', description: 'How many orders and lines were placed?', href: '#/report/po-counts' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={<>Sources: PO counts · Open Commitment · Commitment Ageing · Lifecycle, each at its own version in its scope note and section · {originText(origin, 'Synthetic outputs, not reconciled or certified to SAP', 'Not reconciled or certified to SAP')} · Read only · subject to reconciliation</>}
      />
    </div>
  );
}

export default { id: 'po-overview', title: 'PO Overview', order: 15, area: 'procurement', kind: 'report', Page };
