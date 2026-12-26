// The dedicated business-area dashboards, routed at #/area/<id> by the shell.
//
// Each area renders its title, short decision question, applied scope and real date basis,
// target-style principal visuals, the authorised report links (with stars) and a per-source
// coverage summary. What to fetch and what is unavailable is described in areas.js.
//
// Money rules: the browser only formats. Every figure displayed is a string or count the
// service returned; nothing is summed, netted, converted or averaged here, and a missing figure
// is `—` with a reason, never zero. The only arithmetic is bar/segment width scaling from exact
// decimal magnitudes with BigInt (presentation only). Every panel keeps its own data version,
// coverage and error state; there is no shared cross-service snapshot. With Group EUR selected,
// every area dashboard amount, total and state comes from the server's EUR contracts (see
// area-eur.jsx); the Finance & Payables incomplete-origin panel also reads GroupsEur directly
// (see incomplete-origin-eur.js).
import { MIGRATED, MIGRATED_NOTE, bucketLabel } from './age-bucket.js';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { dated, text } from './api.js';
import { areaById, REPORT_QUESTIONS } from './areas.js';
import { failureMessageFor, safeServiceMessage } from './service-state.js';
import { classifySupplierSpendError } from './supplier-spend-window.js';
import { REPORT_DEFINITIONS } from './library.jsx';
import { decodeGroupKey, encodeGroupKey } from './po-ageing-key.js';
import { serializeSlice } from './report-slice.js';
import { monthLabel } from './home-drill.js';
import { invoicedDrillHash } from './home-company-first.js';
import SortByControl from './sort-control.jsx';
import { sortRecords } from './sort-utils.js';
import { upcoming } from './upcoming.jsx';
import { CompanyFirstSurface, CompanyHierarchy } from './company-first/index.js';
import {
  allocationCoverageRows, allocationSummaryRows, areaPartialNotice,
  areaShowsDocumentCurrency, collectAreaCurrencies, createAreaFormat, currencyCountLabel, parseCompanyCodes,
  procurementCompanyRows, procurementTableState, reportedCompanyCount,
} from './area-company-first.js';
import styles from './area-page-styles.js';
import { resolveTabTarget } from './focus-trap.js';
import { TREND_WITHHELD_REASON, TREND_WITHHELD_TITLE } from './fiscal-complete.js';
import { forgetMeasures, isPublished, originText, useDataOrigin, useIsPublished } from './data-origin.js';
import { useChosenCodes, useCompanyPeriods } from './area-trend.js';
import { companyBasisFirst, companyCurrency, newestYearFirst, openingCurrency, scopeCurrency } from './area-currency.js';
import { noInvoicesText, quietCodes } from './no-invoices.js';
import { datedText } from './date-format.js';
import { SUPPLIER_CLASS_ORIGIN_NOTE } from './report-notes.js';
import { DataDates } from './data-dates.jsx';
import { AREA_MEASURES } from './data-dates-pages.js';
import { AreaEurDashboard, AreaEurScope } from './area-eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, useEurProbe } from './eur-figures.jsx';
import { IncompleteOriginEurControl, OriginEurTable } from './incomplete-origin-eur.jsx';
import { originEurProbeRequest, readOriginEur } from './incomplete-origin-eur.js';
import {
  allocationSummaryEurUrl, commitmentAgeingCoverageUrl, commitmentAgeingGroupsEurUrl,
  commitmentAgeingSummaryEurUrl, committedSummaryEurUrl, dpcCoverageUrl, dpcTotalsEurUrl,
  fiscalTrendEurUrl, invoicedMonthlyEurUrl, invoicedSummaryEurUrl, openCommitmentSummaryEurUrl,
  paidSummaryEurUrl, payablesAgeingCoverageUrl, payablesAgeingGroupsEurUrl, payablesAgeingTotalsEurUrl,
  supplierSpendEurUrl,
} from './area-eur.js';

const PAGE_TOP = 200;
// The companies the caller may see, and the own currency of the chosen ones (AUD-48).
const CompanyCurrencyContext = createContext({ companies: [], preferred: '' });
const AGEING_GROUP_COLUMNS = 'version,company_code,basis,currency,bucket,age_basis,as_of,total_text,line_count';
const AGE_LINE_PAGE = 50;
const FAVOURITES_KEY = 'jod-favourite-reports';
const DATE_IGNORING_CALLS = new Set([
  'open-commitment-summary', 'po-counts-companies', 'po-counts-vendors',
  'timing-coverage', 'dpc-groups', 'fiscal-periods', 'ageing-buckets',
  'commitment-ageing', 'incomplete-origin', 'allocation-summary', 'allocation-coverage',
]);

// The shared exact formatter for one mounted area page. The shell may pass
// validated Numbers & Currency preferences; standalone callers and tests get
// NUMBER_FORMAT_DEFAULTS. Money is never converted through Number here.
const AreaFormatContext = createContext(null);
const DEFAULT_AREA_FORMAT = createAreaFormat();

function useAreaFormat() {
  return useContext(AreaFormatContext) || DEFAULT_AREA_FORMAT;
}

// Renders an exact money value in the shared display style while keeping the
// unrounded source string and ISO available on focus/hover and to assistive
// technology. Missing or invalid values stay a dash, never zero.
function Money({ value, iso, basis, mixed = true }) {
  const format = useAreaFormat();
  const result = format.amountResult(value, { iso, basis, mixed });
  if (!result.ok) {
    return <span className="area-missing" title={result.reason ?? undefined}>—</span>;
  }
  return (
    <span className="area-money" title={result.fullText} aria-label={result.accessibleText}>{result.text}</span>
  );
}

function CountValue({ value, title }) {
  const format = useAreaFormat();
  const result = format.countResult(value);
  if (!result.ok) return <span className="area-missing">—</span>;
  return <span className="area-count" title={title ?? result.fullText}>{result.text}</span>;
}

// Plain text form used where an amount is embedded in a label or aria name.
function amountLabel(format, value, iso, basis) {
  const result = format.amountResult(value, { iso, basis, mixed: true });
  return result.ok ? result.text : '—';
}

function countLabel(format, value) {
  return format.countText(value);
}

// --- small inline stroke icons (real vector paths, no icon font or emoji) -------------------

const ICONS = {
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6M9 16h3',
  invoice: 'M4 2h11l5 5v15H4zM14 2v6h6M8 12h8M8 16h6',
  chart: 'M4 20V9h3v11zM11 20V3h3v17zM18 20V12h3v8z',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  bank: 'M3 21h18M5 21V4h9v17m0-13h5v13M8 8h2M8 12h2M8 16h2',
  layers: 'm3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  right: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
};

function AreaIcon({ name }) {
  const path = ICONS[name];
  if (!path) return null;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

// --- service reads -------------------------------------------------------------------------

async function readJson(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code, noActivity: body.error?.['@jod.no_activity'],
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
      eur: data?.eur ?? null,
    },
  };
}

// The field value only when every returned row agrees on it; a mixed set keeps the value
// null so a single row's date is never presented as the whole dataset's coverage.
function uniformField(rows, field) {
  const values = rows
    .map((row) => row?.[field])
    .filter((value) => value !== null && value !== undefined && value !== '');
  if (!values.length) return { value: null, mixed: false };
  const first = values[0];
  return {
    value: values.every((value) => String(value) === String(first)) ? first : null,
    mixed: values.some((value) => String(value) !== String(first)),
  };
}

function entityPayload({ rows, version }, note) {
  const from = uniformField(rows, 'date_from');
  const to = uniformField(rows, 'date_to');
  const loaded = uniformField(rows, 'loaded_at');
  const first = rows[0] ?? null;
  const fieldText = (field) => (first?.[field] === null || first?.[field] === undefined || first?.[field] === ''
    ? '—' : first[field]);
  const notes = [note];
  if ((from.mixed || to.mixed) && first) {
    notes.push(`Coverage dates vary by returned row; first returned row covers ${fieldText('date_from')} to ${fieldText('date_to')} only, not the whole selection`);
  }
  if (loaded.mixed && first) {
    notes.push(`Loaded dates vary by returned row; first returned row loaded ${fieldText('loaded_at')} only`);
  }
  return {
    rows,
    meta: {
      version,
      coveredFrom: from.value,
      coveredTo: to.value,
      asOf: loaded.value,
      notPublished: [],
      readiness: null,
      note: notes.filter(Boolean).join(' · ') || null,
    },
  };
}

const summaryUrl = (service, view) => `odata/v4/${service}/summary(companies=${text(view.companies)}${dated(view)})`;

// One fetcher per `call` key in areas.js. Each returns { payload, meta } where payload is the
// service result object for summary calls or the rows array for entity reads. Dependent reads
// mirror their report pages: supplierSpend is pinned to the Invoiced summary version it follows,
// and two-step snapshot reads pin Groups to the returned Coverage version.
const FETCHERS = {
  'invoiced-summary': async (view, signal) => summaryPayload(await readJson(summaryUrl('invoiced', view), signal)),
  'invoiced-monthly': async (view, signal) => summaryPayload(
    await readJson(`odata/v4/invoiced/monthly(companies=${text(view.companies)}${dated(view)})`, signal),
  ),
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
    'Coverage dates as published · first 200 rows only',
  ),
  'po-counts-vendors': async (view, signal) => entityPayload(
    await readRows(`odata/v4/po-counts/Vendors?companies=${encodeURIComponent(view.companies)}&$orderby=${encodeURIComponent('po_count desc,company_code,vendor_code,currency')}&$top=${PAGE_TOP}&$skip=0`, signal),
    'Supplier names are not shown · top returned supplier groups ranked by PO count descending (top rows) · first 200 rows only',
  ),
  'timing-coverage': async (view, signal) => entityPayload(
    await readRows(`odata/v4/invoice-timing/Coverage?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,loaded_at,source_invoice_count,pair_rows,ambiguous_invoices&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Ambiguous invoices are unscored · first 200 returned rows only',
  ),
  'dpc-groups': async (view, signal) => {
    const companies = encodeURIComponent(view.companies);
    const coverage = await readRows(
      `odata/v4/down-payment-chains/Coverage?companies=${companies}&$select=version,company_code,period_from,period_through,running_from,running_through,chain_rows,document_rows,segment_rows&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    const pin = coverage.version === null ? '' : `&expected_version=${coverage.version}`;
    const groups = await readRows(
      `odata/v4/down-payment-chains/Groups?companies=${companies}${pin}&$select=version,company_code,currency,certified_period,certified_running_total,awaiting_release,released,payable,retention_held,paid,still_to_pay&$orderby=company_code,currency&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw Object.assign(new Error('Down-payment-chain coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
    }
    const firstCoverage = coverage.rows[0] ?? null;
    const firstGroup = groups.rows[0] ?? null;
    const covFrom = uniformField(coverage.rows, 'period_from');
    const covTo = uniformField(coverage.rows, 'period_through');
    const grpFrom = uniformField(groups.rows, 'date_from');
    const grpTo = uniformField(groups.rows, 'date_to');
    const loaded = uniformField(groups.rows, 'loaded_at');
    const notes = ['Certified running total is separate from period measures', 'Paid is posted money, kept separate from requests', 'no FI totals', 'first 200 returned rows only'];
    if ((covFrom.mixed || covTo.mixed) && firstCoverage) {
      notes.push(`Coverage windows vary by returned company row; first returned row covers ${firstCoverage.period_from ?? '—'} to ${firstCoverage.period_through ?? '—'} only, not the whole selection (see the coverage table)`);
    }
    if (loaded.mixed && firstGroup) {
      notes.push(`Loaded dates vary by returned row; first returned row loaded ${firstGroup.loaded_at ?? '—'} only`);
    }
    return {
      rows: groups.rows,
      coverageRows: coverage.rows,
      meta: {
        version: coverage.version ?? groups.version,
        coveredFrom: covFrom.value ?? grpFrom.value,
        coveredTo: covTo.value ?? grpTo.value,
        asOf: loaded.value,
        notPublished: [],
        readiness: null,
        note: notes.join(' · '),
      },
    };
  },
  'fiscal-periods': async (view, signal) => entityPayload(
    await readRows(`odata/v4/fiscal-periods/Periods?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,fiscal_year,fiscal_period,basis,currency,origin,total,lines&$orderby=company_code,fiscal_year,fiscal_period,basis,currency,origin&$top=${PAGE_TOP}&$skip=0`, signal),
    'First 200 returned rows only',
  ),
  'allocation-summary': async (view, signal) => {
    const data = await readJson(`odata/v4/allocation/summary(companies=${text(view.companies)})`, signal);
    return {
      data,
      meta: {
        version: data?.version ?? null,
        coveredFrom: null,
        coveredTo: null,
        notPublished: Array.isArray(data?.not_published) ? data.not_published : [],
        readiness: data?.readiness ?? null,
        note: 'Allocation totals stay separate by company, basis and currency; no cross-currency total is combined',
      },
    };
  },
  'allocation-coverage': async (view, signal) => entityPayload(
    await readRows(`odata/v4/allocation/Coverage?companies=${encodeURIComponent(view.companies)}&$select=version,company_code,source_line_count,account_row_count&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`, signal),
    'Allocation coverage counts by company · first 200 returned rows only',
  ),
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
        note: 'Unpaid invoices from before the loaded year are missing · age buckets shown as returned · first 200 returned rows only · buckets are partial when more exist',
      },
    };
  },
  'commitment-ageing': async (view, signal) => {
    const companies = encodeURIComponent(view.companies);
    const coverage = await readRows(
      `odata/v4/commitment-ageing/Coverage?companies=${companies}&$select=version,company_code,business_date,time_zone,metric_revision,max_lookback_days,categories,included_states,included_lines,lines_outside_window,lines_truncated&$orderby=company_code&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    const pin = coverage.version === null ? '' : `&expected_version=${coverage.version}`;
    const groups = await readRows(
      `odata/v4/commitment-ageing/Groups?companies=${companies}${pin}&$select=version,company_code,basis,currency,category,bucket,open_commitment,lines&$orderby=company_code,basis,currency,category,bucket&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw Object.assign(new Error('Commitment Ageing coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
    }
    const firstCoverage = coverage.rows[0] ?? null;
    const businessDate = uniformField(coverage.rows, 'business_date');
    const notes = ['Business-date snapshot from PO document date (not a delivery date)', 'published buckets 0-30, 31-60, 61-90, 91+', 'first 200 returned rows only'];
    if (businessDate.mixed && firstCoverage) {
      notes.push(`Business dates vary by returned coverage row; first returned row business date ${firstCoverage.business_date ?? '—'} only, not the whole selection`);
    }
    return {
      rows: groups.rows,
      coverageRows: coverage.rows,
      meta: {
        version: coverage.version ?? groups.version,
        coveredFrom: null,
        coveredTo: null,
        asOf: businessDate.value,
        notPublished: [],
        readiness: null,
        note: notes.join(' · '),
      },
    };
  },
  'incomplete-origin': async (view, signal, options = {}) => {
    // AUD-57: with nothing published the service is not asked; the panel says the same as its refusal would.
    if (!(await isPublished('incomplete-origin'))) {
      throw Object.assign(new Error('Incomplete-origin has not been published for this selection'), { code: 'SourceNotPublished', status: 424 });
    }
    if (options.eur) {
      const { version, coverage, groups, rateType } = await readOriginEur(view.companies, signal,
        { expectedRateType: options.expectedRateType ?? null });
      return {
        rows: groups,
        coverageRows: coverage,
        meta: {
          version,
          coveredFrom: null,
          coveredTo: null,
          asOf: null,
          notPublished: [],
          readiness: null,
          eur: true,
          rateType,
          note: 'Incomplete-origin groups in group currency EUR, converted and added by the server; a missing origin and a line without a rate are never zero',
        },
      };
    }
    const companies = encodeURIComponent(view.companies);
    const coverage = await readRows(
      `odata/v4/incomplete-origin/Coverage?companies=${companies}&$select=version,company_code,basis,currency,expected_origins,source_rows,source_total_text&$orderby=company_code,basis,currency&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    const pin = coverage.version === null ? '' : `&expected_version=${coverage.version}`;
    const groups = await readRows(
      `odata/v4/incomplete-origin/Groups?companies=${companies}${pin}&$select=version,company_code,basis,currency,metric_revision,expected_origins,po_total,non_po_total,total_text,missing_origins&$orderby=company_code,basis,currency&$top=${PAGE_TOP}&$skip=0`,
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw Object.assign(new Error('Incomplete-origin coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
    }
    return {
      rows: groups.rows,
      coverageRows: coverage.rows,
      meta: {
        version: coverage.version ?? groups.version,
        coveredFrom: null,
        coveredTo: null,
        asOf: null,
        notPublished: [],
        readiness: null,
        note: 'Incomplete-origin groups flag a missing required origin; no total across companies, bases or currencies · first 200 returned rows only',
      },
    };
  },
};

// Group currency EUR reads (decision 37): the same calls with the server's EUR contract. Each answer carries the
// server's figure and state; nothing is converted or added here. Count-only reads use the company-currency
// fetchers above unchanged.
const versionConflict = (message) => Object.assign(new Error(message), { code: 'VersionChanged' });

const EUR_FETCHERS = {
  'invoiced-summary': async (view, signal) => summaryPayload(await readJson(invoicedSummaryEurUrl(view), signal)),
  'invoiced-monthly': async (view, signal) => summaryPayload(await readJson(invoicedMonthlyEurUrl(view), signal)),
  'paid-summary': async (view, signal) => summaryPayload(await readJson(paidSummaryEurUrl(view), signal)),
  'committed-summary': async (view, signal) => summaryPayload(await readJson(committedSummaryEurUrl(view), signal)),
  'open-commitment-summary': async (view, signal) => summaryPayload(await readJson(openCommitmentSummaryEurUrl(view), signal)),
  'supplier-spend': async (view, signal) => {
    const summary = await readJson(invoicedSummaryEurUrl(view), signal);
    const spend = await readJson(supplierSpendEurUrl(view, summary.version), signal);
    if (spend.version !== summary.version) {
      throw versionConflict('The Invoiced and supplier-class versions differ.');
    }
    const payload = summaryPayload(spend, 'Supplier classes pinned to the Invoiced summary version');
    payload.meta.coveredFrom = summary.covered_from ?? null;
    payload.meta.coveredTo = summary.covered_to ?? null;
    payload.meta.readiness = spend.readiness ?? summary.readiness ?? null;
    payload.meta.notPublished = spend.not_published ?? [];
    return payload;
  },
  'fiscal-periods': async (view, signal) => {
    const data = await readJson(fiscalTrendEurUrl(view), signal);
    return {
      rows: Array.isArray(data?.rows) ? data.rows : [],
      meta: {
        version: data?.version ?? null,
        coveredFrom: null,
        coveredTo: null,
        asOf: null,
        notPublished: Array.isArray(data?.not_published) ? data.not_published : [],
        readiness: null,
        note: 'Fiscal periods in EUR summed by the server over the chosen companies',
        eur: data?.eur ?? null,
      },
    };
  },
  'commitment-ageing': async (view, signal) => {
    const companies = view.companies;
    const coverage = await readRows(commitmentAgeingCoverageUrl(companies), signal);
    const summary = await readJson(commitmentAgeingSummaryEurUrl(companies, coverage.version), signal);
    if (coverage.version !== null && summary?.version !== undefined && coverage.version !== summary.version) {
      throw versionConflict('Commitment ageing coverage and summary did not come from the same publication version.');
    }
    const groups = await readRows(
      commitmentAgeingGroupsEurUrl(companies, { version: coverage.version, rateType: summary?.eur?.rate_type }),
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw versionConflict('Commitment ageing coverage and groups did not come from the same publication version.');
    }
    const businessDate = uniformField(coverage.rows, 'business_date');
    return {
      rows: groups.rows,
      coverageRows: coverage.rows,
      summary,
      meta: {
        version: coverage.version ?? summary?.version ?? null,
        coveredFrom: null,
        coveredTo: null,
        asOf: businessDate.value,
        notPublished: summary?.not_published ?? [],
        readiness: null,
        note: 'Business-date snapshot from PO document date (not a delivery date) · EUR buckets and groups as returned by the server · first 200 returned rows only',
        eur: summary?.eur ?? null,
      },
    };
  },
  'ageing-buckets': async (view, signal) => {
    const companies = view.companies;
    const coverage = await readRows(payablesAgeingCoverageUrl(companies), signal);
    const totals = await readJson(payablesAgeingTotalsEurUrl(companies), signal);
    if (coverage.version !== null && totals?.version !== undefined && coverage.version !== totals.version) {
      throw versionConflict('Payables Ageing coverage and totals did not come from the same publication version.');
    }
    const groups = await readRows(
      payablesAgeingGroupsEurUrl(companies, { version: coverage.version, rateType: totals?.eur?.rate_type }),
      signal,
    );
    if (coverage.version !== null && groups.version !== null && coverage.version !== groups.version) {
      throw versionConflict('Payables Ageing coverage and groups did not come from the same publication version.');
    }
    return {
      rows: groups.rows,
      meta: {
        version: coverage.version ?? totals?.version ?? null,
        coveredFrom: null,
        coveredTo: null,
        asOf: null,
        notPublished: totals?.not_published ?? [],
        readiness: null,
        note: 'Unpaid invoices from before the loaded year are missing · EUR age buckets as returned by the server · first 200 returned rows only',
        eur: totals?.eur ?? null,
        totals: Array.isArray(totals?.totals) ? totals.totals : [],
      },
    };
  },
  'dpc-groups': async (view, signal) => {
    const companies = view.companies;
    const coverage = await readRows(dpcCoverageUrl(companies), signal);
    const totals = await readJson(dpcTotalsEurUrl(companies), signal);
    if (coverage.version !== null && totals?.version !== undefined && coverage.version !== totals.version) {
      throw versionConflict('Down-payment-chain coverage and EUR totals did not come from the same publication version.');
    }
    const firstCoverage = coverage.rows[0] ?? null;
    const covFrom = uniformField(coverage.rows, 'period_from');
    const covTo = uniformField(coverage.rows, 'period_through');
    const notes = ['Certified running total is separate from period measures', 'Paid is posted money, kept separate from requests', 'no FI totals', 'EUR at the rate of the period end · first 200 returned rows only'];
    if ((covFrom.mixed || covTo.mixed) && firstCoverage) {
      notes.push(`Coverage windows vary by returned company row; first returned row covers ${firstCoverage.period_from ?? '—'} to ${firstCoverage.period_through ?? '—'} only, not the whole selection (see the coverage table)`);
    }
    return {
      rows: [],
      coverageRows: coverage.rows,
      figures: Array.isArray(totals?.figures) ? totals.figures : [],
      meta: {
        version: coverage.version ?? totals?.version ?? null,
        coveredFrom: covFrom.value,
        coveredTo: covTo.value,
        asOf: null,
        notPublished: totals?.not_published ?? [],
        readiness: null,
        note: notes.join(' · '),
        eur: totals?.eur ?? null,
      },
    };
  },
  'allocation-summary': async (view, signal) => {
    const data = await readJson(allocationSummaryEurUrl(view), signal);
    return {
      data,
      meta: {
        version: data?.version ?? null,
        coveredFrom: null,
        coveredTo: null,
        notPublished: Array.isArray(data?.not_published) ? data.not_published : [],
        readiness: data?.readiness ?? null,
        note: 'Allocation totals in EUR converted by the server at each line\'s order date; no browser conversion or total',
        eur: data?.eur ?? null,
      },
    };
  },
};

// --- display extraction: select returned rows/fields only, never combine amounts -----------

const valueText = (value) => (value === undefined || value === null ? '—' : String(value));
const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : basis === 'DOCUMENT' ? 'Document' : valueText(basis));
const originLabel = (origin) => (origin === 'NON_PO' ? 'No PO' : valueText(origin));
const originTitle = (origin) => (origin === 'NON_PO' ? 'Without a PO' : origin === 'PO' ? 'With a PO' : valueText(origin));
const joinLabel = (...parts) => parts.filter(Boolean).join(' · ');

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

const summaryRowsAll = (payload) => (Array.isArray(payload?.data?.totals) ? payload.data.totals : []);

function summaryRowsFor(payload, descriptor) {
  const rows = summaryRowsAll(payload);
  if (descriptor.basis) return rows.filter((row) => row.basis === descriptor.basis);
  const documentRows = rows.filter((row) => row.basis === 'DOCUMENT');
  return documentRows.length ? documentRows : rows;
}

function basisOmittedNote(payload, descriptor) {
  if (!payload || descriptor?.basis) return '';
  const rows = summaryRowsAll(payload);
  const hasDocument = rows.some((row) => row.basis === 'DOCUMENT');
  const hasOtherBasis = rows.some((row) => row.basis && row.basis !== 'DOCUMENT');
  return hasDocument && hasOtherBasis
    ? 'Document-basis rows only here; Local-basis rows are omitted on this panel and are in the report.'
    : '';
}

function itemsForDescriptor(descriptor, payload, format = DEFAULT_AREA_FORMAT) {
  if (!payload) return [];
  const item = (label, raw, currency) => {
    const result = format.amountResult(raw, { iso: currency, mixed: true });
    return {
      label,
      value: result.ok ? result.text : '—',
      exact: result.ok ? result.fullText : null,
      accessible: result.ok ? result.accessibleText : 'No value returned',
      currency: '',
      iso: currency ?? '',
    };
  };
  if (descriptor.kind === 'summary') {
    const field = descriptor.field ?? 'total';
    return summaryRowsFor(payload, descriptor).map((row) => item(
      joinLabel(row.company_code, row.basis ? basisLabel(row.basis) : null,
        row.origin ? originLabel(row.origin) : null, row.currency),
      row[field], row.currency,
    ));
  }
  if (descriptor.kind === 'entity') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    return rows.map((row) => item(
      joinLabel(
        row.company_code,
        row.basis ? basisLabel(row.basis) : null,
        row.origin ? originLabel(row.origin) : null,
        row.currency,
        row.fiscal_year && row.fiscal_period !== undefined && row.fiscal_period !== null
          ? `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`
          : null,
      ),
      row[descriptor.field], row.currency,
    ));
  }
  if (descriptor.kind === 'supplierSpend') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    return groups.map((group) => item(
      joinLabel(group.company_code, basisLabel(group.basis), group.currency),
      group.invoiced, group.currency,
    ));
  }
  return [];
}

function barsForChart(descriptor, payload, chartOptions = {}, format = DEFAULT_AREA_FORMAT) {
  if (!payload) return { bars: [], unit: '', extraNote: '' };
  if (descriptor.kind === 'summaryCurrency') {
    let rows = summaryRowsFor(payload, descriptor);
    const currency = descriptor.currency
      || openingCurrency([...new Set(rows.map((row) => row.currency).filter(Boolean))], chartOptions?.preferred);
    if (descriptor.currency) rows = rows.filter((row) => row.currency === descriptor.currency);
    const bars = rows.filter((row) => !row.currency || row.currency === currency).map((row) => {
      const result = format.amountResult(row[descriptor.field ?? 'total'], { iso: row.currency ?? currency, mixed: true });
      return {
        label: joinLabel(row.company_code, row.origin ? originLabel(row.origin) : null),
        rawValue: valueText(row[descriptor.field ?? 'total']),
        value: result.ok ? result.text : '—',
        accessible: result.ok ? result.accessibleText : 'No value returned',
        currency: '',
      };
    });
    const notes = [];
    const allRows = summaryRowsFor(payload, descriptor);
    if (!descriptor.currency && allRows.some((row) => row.currency !== currency)) {
      notes.push(`Only ${currency} is charted here; the other currencies are in the report.`);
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
    const sourceRows = Array.isArray(payload.rows) ? payload.rows : [];
    const rows = Array.isArray(chartOptions?.rows) ? chartOptions.rows : sourceRows;
    const currencies = sourceRows.filter((row) => row.currency).map((row) => row.currency);
    const currency = chartOptions?.currency ?? openingCurrency([...new Set(currencies)], chartOptions?.preferred);
    const shown = currency ? rows.filter((row) => row.currency === currency) : rows;
    const countChart = descriptor.valueKind === 'count';
    const poCount = descriptor.field === 'po_count';
    const bars = shown.map((row) => {
      if (countChart) {
        const result = format.countResult(row[descriptor.field]);
        return {
          label: poCount && row.vendor_code
            ? joinLabel(row.company_code, row.vendor_code)
            : row.company_code,
          rawValue: valueText(row[descriptor.field]),
          value: result.ok ? result.text : '—',
          accessible: result.ok ? result.accessibleText : 'No value returned',
          valueUnit: poCount ? 'POs' : '',
          currency: '',
        };
      }
      const result = format.amountResult(row[descriptor.field], { iso: row.currency ?? currency, mixed: true });
      return {
        label: poCount && row.vendor_code
          ? joinLabel(row.company_code, row.vendor_code)
          : row.company_code,
        rawValue: valueText(row[descriptor.field]),
        value: result.ok ? result.text : '—',
        accessible: result.ok ? result.accessibleText : 'No value returned',
        valueUnit: '',
        currency: '',
      };
    });
    const unit = countChart
      ? (poCount ? 'PO count (not spend)' : 'Count')
      : `Amount in ${currency}`;
    const notes = [];
    if (currencies.some((value) => value !== currency)) {
      notes.push(`Only ${currency} is charted here; the other currencies are in the report.`);
    }
    if (poCount && sourceRows.some((row) => row.vendor_code)) {
      notes.push('Top returned supplier groups ranked by PO count descending (top rows), capped at the first 200 returned rows; chart order follows the selected sort. Purchase order counts are not spend; other currencies are in the report if multiple.');
    }
    if (countChart && !sourceRows.some((row) => row.vendor_code)) {
      notes.push('Date-free PO count by company as published (no monthly PO history is published); coverage dates are in the table and report.');
    }
    return { bars, unit, extraNote: notes.join(' ') };
  }
  if (descriptor.kind === 'supplierClasses') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    const group = groups.find((entry) => entry.currency === chartOptions?.preferred) ?? groups[0];
    if (!group) return { bars: [], unit: '', extraNote: '' };
    const entries = SUPPLIER_CLASSES.map(([key, label]) => {
      const bucket = (group.buckets ?? []).find((entry) => entry.bucket === key);
      return { bucket: key, label, amount: bucket ? bucket.amount : null };
    });
    const ordered = chartOptions?.classSort
      ? sortRecords(entries, chartOptions.classSort, { amount: 'decimal', bucket: 'text' }, ['bucket'])
      : entries;
    const bars = ordered.map((entry) => {
      if (entry.amount === null || entry.amount === undefined) {
        return { label: entry.label, rawValue: '—', value: '—', accessible: 'No value returned', currency: '' };
      }
      const result = format.amountResult(entry.amount, { iso: group.currency, mixed: true });
      return {
        label: entry.label,
        rawValue: valueText(entry.amount),
        value: result.ok ? result.text : '—',
        accessible: result.ok ? result.accessibleText : 'No value returned',
        currency: '',
      };
    });
    return {
      bars,
      unit: `${group.company_code} · ${basisLabel(group.basis)} · amount in ${group.currency}`,
      extraNote: groups.length > 1 ? `${group.company_code} · ${group.currency} is charted here; the other groups are in the report.` : '',
    };
  }
  if (descriptor.kind === 'supplierCompany') {
    const groups = Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    const currency = openingCurrency([...new Set(groups.map((group) => group.currency))], chartOptions?.preferred);
    const bars = groups.filter((group) => group.currency === currency).map((group) => {
      const result = format.amountResult(group.invoiced, { iso: group.currency ?? currency, mixed: true });
      return {
        label: joinLabel(group.company_code, basisLabel(group.basis)),
        rawValue: valueText(group.invoiced),
        value: result.ok ? result.text : '—',
        accessible: result.ok ? result.accessibleText : 'No value returned',
        currency: '',
      };
    });
    return { bars, unit: `Amount in ${currency}`, extraNote: groups.some((group) => group.currency !== currency) ? `Only ${currency} is charted here; the other currencies are in the report.` : '' };
  }
  if (descriptor.kind === 'fiscalPeriods') {
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const first = rows[0];
    if (!first) return { bars: [], unit: '', extraNote: '' };
    const sameGroup = (row) => row.company_code === first.company_code && row.basis === first.basis
      && row.currency === first.currency && row.origin === first.origin;
    const bars = rows.filter(sameGroup).map((row) => {
      const result = format.amountResult(row.total, { iso: row.currency ?? first.currency, mixed: true });
      return {
        label: `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`,
        rawValue: valueText(row.total),
        value: result.ok ? result.text : '—',
        accessible: result.ok ? result.accessibleText : 'No value returned',
        currency: '',
      };
    });
    return {
      bars,
      unit: `${first.company_code} · ${basisLabel(first.basis)} · ${first.origin ? originLabel(first.origin) : ''} · amount in ${first.currency}`,
      extraNote: rows.some((row) => !sameGroup(row)) ? 'The first company, basis, currency and origin group is charted here; the others are in the report.' : '',
    };
  }
  return { bars: [], unit: '', extraNote: '' };
}

// Bar/segment widths only: exact decimal magnitudes as BigInt, scaled against the largest bar
// (or the sum for a proportional origin band). Displayed values stay the returned strings.
const AMOUNT_PATTERN = /^-?\d+(?:\.\d+)?$/;
const isExactAmount = (value) => AMOUNT_PATTERN.test(String(value));
const isNegativeAmount = (value) => isExactAmount(value) && String(value).startsWith('-') && /[1-9]/.test(String(value));
const isZeroAmount = (value) => isExactAmount(value) && !/[1-9]/.test(String(value));

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

const rawBarValue = (bar) => (bar?.rawValue !== undefined ? bar.rawValue : bar?.value);

function barWidths(bars, longest = 5000) {
  let scale = 0;
  for (const bar of bars) {
    const raw = rawBarValue(bar);
    if (!isExactAmount(raw)) continue;
    const fraction = String(raw).split('.')[1]?.length ?? 0;
    if (fraction > scale) scale = fraction;
  }
  const magnitudes = bars.map((bar) => {
    const raw = rawBarValue(bar);
    return isExactAmount(raw) ? exactMagnitude(raw, scale) : 0n;
  });
  let largest = 0n;
  for (const value of magnitudes) {
    const magnitude = value < 0n ? -value : value;
    if (magnitude > largest) largest = magnitude;
  }
  return magnitudes.map((value) => {
    const magnitude = value < 0n ? -value : value;
    return largest > 0n ? Number((magnitude * BigInt(longest)) / largest) / 100 : 0;
  });
}

// AUD-82: in a row chart the longest bar fills its track; with a negative amount among them it keeps half.
const trackWidths = (bars) => barWidths(bars, bars.some((bar) => isNegativeAmount(rawBarValue(bar))) ? 5000 : 10000);

function shareWidths(values) {
  let scale = 0;
  for (const value of values) {
    const fraction = String(value).split('.')[1]?.length ?? 0;
    if (fraction > scale) scale = fraction;
  }
  const magnitudes = values.map((value) => {
    const magnitude = exactMagnitude(value, scale);
    return magnitude < 0n ? -magnitude : magnitude;
  });
  const total = magnitudes.reduce((sum, value) => sum + value, 0n);
  return magnitudes.map((value) => (total > 0n ? Number((value * 10000n) / total) / 100 : 0));
}

// --- panel states --------------------------------------------------------------------------

function classifyError(error) {
  if (error?.code === 'SourceNotPublished' || error?.status === 424) return 'not-published';
  if (error?.code === 'VersionChanged' || error?.status === 409) return 'version-changed';
  if (error?.status === 404) return 'unavailable';
  if (classifySupplierSpendError(error).kind === 'too-many-rows') return 'limit';
  return 'error';
}

function emptyMessage(meta) {
  if (meta?.readiness === 'wrong-period') {
    return {
      title: '— No rows for this date range.',
      body: `The published data covers ${datedText(meta.coveredFrom ?? '—')} to ${datedText(meta.coveredTo ?? '—')}. Widen or change the date range. An empty result does not mean a zero amount.`,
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
    meta.coveredFrom && meta.coveredTo ? `Coverage ${datedText(meta.coveredFrom)} to ${datedText(meta.coveredTo)}` : null,
    meta.asOf ? `${asOfLabel} ${meta.asOf}` : null,
    meta.readiness === 'partial' ? 'Partial coverage for the selected dates' : null,
    meta.notPublished?.length ? `Not published for: ${meta.notPublished.join(', ')}` : null,
    meta.note,
  ];
  return datedText(parts.filter(Boolean).join(' · '));
}

function panelFootnote(descriptor, payload) {
  return [
    footnoteText(payload?.meta, descriptor?.asOfLabel ?? 'Loaded', descriptor?.source ?? null),
    basisOmittedNote(payload, descriptor),
  ].filter(Boolean).join(' · ');
}

function StatePanel({ state, label, error, meta, onRetry }) {
  if (state === 'loading') {
    return <p role="status" className="area-state"><span className="area-spinner" aria-hidden="true" />Loading {label.toLowerCase()}…</p>;
  }
  if (state === 'no-scope') return null;
  if (state === 'not-published') {
    return <p className="area-state"><strong>— Not published yet.</strong> Missing publication is not an empty result and does not mean zero. Open the report, or try another scope.</p>;
  }
  if (state === 'limit') {
    return <p className="area-state"><strong>— Supplier-class limit reached.</strong> The supplier-class breakdown is too large for these dates. Invoiced totals are unchanged. Open Spend by supplier class to narrow the supplier-class dates; the dashboard scope is not changed.</p>;
  }
  if (state === 'unavailable') {
    return <p className="area-state"><strong>— Not available yet.</strong> This figure needs a summary that is not published yet. The report rows may still be available.</p>;
  }
  if (state === 'version-changed') {
    return <p role="alert" className="area-state area-state-error">The data version changed while this panel was loading, so its previous values are withheld.
      <button type="button" className="area-mini-btn" onClick={onRetry}>Refresh</button></p>;
  }
  if (state === 'empty') {
    const empty = emptyMessage(meta);
    return <p className="area-state"><strong>{empty.title}</strong> {empty.body}</p>;
  }
  return <p role="alert" className="area-state area-state-error">
    {failureMessageFor(error, label, 'the service could not be loaded')}{' '}
    <button type="button" className="area-mini-btn" onClick={onRetry}>Retry</button>
  </p>;
}

function panelState({ hasScope, result, count }) {
  if (!hasScope) return 'no-scope';
  if (!result) return 'loading';
  if (result.status === 'error') return classifyError(result.error);
  return count > 0 ? 'ready' : 'empty';
}

// --- shared panels -------------------------------------------------------------------------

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

function HeadlinePanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry, bare = false }) {
  const format = useAreaFormat();
  const items = result?.status === 'ready' ? itemsForDescriptor(descriptor, result.payload, format) : [];
  const state = panelState({ hasScope, result, count: items.length });
  const exact = items.map((item) => `${item.label}: ${item.accessible}`).join(' · ');
  return (
    <section className={`area-panel area-figure${bare ? ' area-figure-bare' : ''}`} aria-label={`${descriptor.label} headline`}>
      <span className="area-figure-label">{descriptor.label}</span>
      {state === 'ready' ? (
        <>
          <div className="area-figure-values">
            {items.map((item) => (
              <div className="area-figure-item" key={`${item.label}|${item.value}`} title={item.exact || exact}>
                <span className="area-figure-amount">
                  <span aria-label={item.accessible}>{item.value}</span>
                  {item.currency && <span className="area-figure-unit">{item.currency}</span>}
                </span>
                <span className="area-figure-item-label">{item.label}</span>
              </div>
            ))}
          </div>
          <p className="area-footnote">{panelFootnote(descriptor, result.payload)}</p>
          <HowCalculated descriptor={descriptor} />
        </>
      ) : (
        <>
          <span className="area-card-big" aria-hidden="true">—</span>
          <StatePanel state={state} label={descriptor.label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
        </>
      )}
      <button type="button" className="area-link-btn" onClick={() => onNavigate(descriptor.reportId)}
        aria-label={`Open report — the ${reportTitle} report`}>
        Open report <AreaIcon name="right" />
      </button>
    </section>
  );
}

function ChartPanel({
  descriptor, result, hasScope, reportTitle, onNavigate, onRetry, headingLevel,
  controls = null, chartOptions = undefined,
}) {
  const format = useAreaFormat();
  const { preferred } = useContext(CompanyCurrencyContext);
  const { bars, unit, extraNote } = result?.status === 'ready'
    ? barsForChart(descriptor, result.payload, { preferred, ...chartOptions }, format)
    : { bars: [], unit: '', extraNote: '' };
  const state = panelState({ hasScope, result, count: bars.length });
  const widths = state === 'ready' ? trackWidths(bars) : [];
  const Heading = headingLevel ?? 'h2';
  const barValue = (bar) => `${bar.value}${bar.valueUnit ? ` ${bar.valueUnit}` : ''}${bar.currency ? ` ${bar.currency}` : ''}`;
  return (
    <section className={`area-panel area-chart${descriptor.featured ? ' area-chart-featured' : ''}`} aria-label={descriptor.title}>
      <Heading>{descriptor.title}</Heading>
      {state === 'ready' && controls && <div className="area-chart-controls">{controls}</div>}
      {state === 'ready' && unit && <p className="area-chart-unit">{unit}</p>}
      {state === 'ready' ? (
        <div className="area-chart-bars" role="group" aria-label={descriptor.title}>
          {bars.map((bar, index) => (
            <button type="button" className="area-bar-row" key={`${bar.label}|${bar.value}|${index}`}
              onClick={() => onNavigate(descriptor.reportId)}
              title={bar.accessible || undefined}
              aria-label={`${bar.label}: ${bar.accessible || barValue(bar)}${bar.valueUnit ? ` ${bar.valueUnit}` : ''}. Open the ${reportTitle} report.`}>
              <span className="area-bar-label">{bar.label}</span>
              <span className="area-bar-track" aria-hidden="true">
                <span className={`area-bar-fill${isNegativeAmount(rawBarValue(bar)) ? ' negative' : ''}`}
                  style={{ width: `${widths[index]}%` }} />
              </span>
              <span className="area-bar-value">{' '}{barValue(bar)}</span>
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

function MetricCard({
  label, icon, primary = false, state, items = [], result, hasScope, reportId, reportTitle,
  onNavigate, onRetry, customUnavailable = '', extraNote = '',
}) {
  return (
    <article className={`area-card${primary ? ' area-card-primary' : ''}`} aria-label={label}>
      <div className="area-card-head">
        <span className="area-card-icon"><AreaIcon name={icon} /></span>
        <span>{label}</span>
      </div>
      {customUnavailable ? (
        <>
          <span className="area-card-big" aria-hidden="true">—</span>
          <p className="area-state">{customUnavailable}</p>
        </>
      ) : state === 'ready' ? (
        items.length === 1 ? (
          <>
            <span className="area-card-big">{items[0].value}{items[0].unit ? <span className="area-card-small"> {items[0].unit}</span> : null}</span>
            <span className="area-card-small">{items[0].label}</span>
          </>
        ) : (
          <ul className="area-card-list">
            {items.map((item, index) => (
              <li key={`${item.label}|${item.value}|${index}`}>
                <b>{item.value}{item.unit ? ` ${item.unit}` : ''}</b>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          <span className="area-card-big" aria-hidden="true">—</span>
          {state !== 'no-scope' && <StatePanel state={state} label={label} error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />}
        </>
      )}
      {extraNote && <span className="area-card-small">{extraNote}</span>}
      {reportId && (
        <button type="button" className="area-card-link" onClick={() => onNavigate(reportId)}
          aria-label={`Open report — the ${reportTitle} report`}>
          Open report <AreaIcon name="right" />
        </button>
      )}
    </article>
  );
}

function UnavailablePanel({ item, badge = 'Unavailable', role = 'group' }) {
  const isUpcoming = item.status === 'upcoming';
  return (
    <div className={`area-panel area-notice${isUpcoming ? ' area-upcoming' : ''}`} role={role}
      aria-label={`${item.title}: ${isUpcoming ? 'Upcoming' : badge}`}>
      <div className="area-panel-head">
        <h2>{item.title}</h2>
        <span className={`area-badge ${isUpcoming ? 'violet' : 'warn'}`}>{isUpcoming ? 'Upcoming' : badge}</span>
      </div>
      {item.reason && <p>{item.reason}</p>}
      {item.owner && <p><strong>Owner:</strong> {item.owner}</p>}
    </div>
  );
}

function SupportingPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const rows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  const state = panelState({ hasScope, result, count: rows.length });
  const metrics = Array.isArray(descriptor.metrics) ? descriptor.metrics : [];
  return (
    <section className="area-panel area-supporting" aria-label={descriptor.label}>
      <h3>{descriptor.label}</h3>
      {state === 'ready' ? (
        <>
          {rows.map((row, index) => (
            <div className="area-supporting-row" key={`${row.company_code ?? 'row'}|${index}`}>
              <p className="area-supporting-row-label">{joinLabel(row.company_code, row.currency)}</p>
              <dl className="area-supporting-metrics">
                {metrics.map((metric) => (
                  <div key={metric.field} data-field={metric.field}>
                    <dt>{metric.label}</dt>
                    <dd>
                      {metric.kind === 'amount'
                        ? <Money value={row[metric.field]} iso={row.currency} />
                        : <CountValue value={row[metric.field]} />}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          <p className="area-section-links">
            <button type="button" className="area-link-btn" onClick={() => onNavigate(descriptor.reportId)}
              aria-label={`Open report — the ${reportTitle} report`}>
              Open report <AreaIcon name="right" />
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
  if (value === null || value === undefined || value === '') return 'Finance basis decision pending';
  if (value === 'posting_date') return 'Invoice age · posting_date';
  return String(value);
}

function AgeingBucketsPanel({ descriptor, result, hasScope, reportTitle, onNavigate, onRetry }) {
  const rows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  const state = panelState({ hasScope, result, count: rows.length });
  return (
    <section className="area-panel area-supporting area-ageing" aria-label={descriptor.label}>
      <div className="area-ageing-head">
        <h3>{descriptor.label}</h3>
        <button type="button" className="area-link-btn" onClick={() => onNavigate(descriptor.reportId)}
          aria-label={`Open ageing report — the ${reportTitle} report`}>
          Open ageing report <AreaIcon name="right" />
        </button>
      </div>
      {state === 'ready' ? (
        <>
          <p className="area-ageing-note">Invoice age — open since posting date. Open supplier invoice age buckets by company, basis, currency and age basis as returned, with the published as-of date shown verbatim. Posting-date ageing only; payment-term ageing is not available. Normal vendor items form the payable; standard SAP special G/L items are shown separately and are never treated as Jones down-payment chains (decisions 32 and 33). Buckets, bases and currencies are kept separate; no combined total is calculated.</p>
          <div className="area-table-wrap" role="region" aria-label="Invoice age bucket rows" tabIndex={0}
            onKeyDown={scrollTableWithKeyboard}>
            <table className="area-table area-ageing-table">
              <caption className="area-sr">Open supplier invoice age buckets by company, basis, currency, age basis and as-of date as returned</caption>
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
                    <td>{valueText(bucketLabel(row.bucket))}{row.bucket === MIGRATED && <><br /><small>{MIGRATED_NOTE}</small></>}</td>
                    <td className="amount"><Money value={row.total_text} iso={row.currency} /></td>
                    <td>{ageBasisText(row.age_basis)}</td>
                    <td>{datedText(valueText(row.as_of))}</td>
                    <td className="amount"><CountValue value={row.line_count} /></td>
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

// --- favourites (report ids only; harmless display preference) -----------------------------

function readFavouriteIds() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FAVOURITES_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

function useFavourites(controlledIds, onToggle) {
  const [localIds, setLocalIds] = useState(readFavouriteIds);
  const ids = Array.isArray(controlledIds) ? controlledIds : localIds;
  const toggle = (id) => {
    if (typeof onToggle === 'function') { onToggle(id); return; }
    setLocalIds((previous) => {
      const next = previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id];
      try { window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  };
  return [new Set(ids), toggle];
}

// --- report links and coverage -------------------------------------------------------------

function orderedReportsFor(area, reports) {
  const remaining = new Map((Array.isArray(reports) ? reports : []).map((report) => [report.id, report]));
  const ordered = [];
  for (const id of area.reportIds ?? []) {
    if (remaining.has(id)) {
      ordered.push(remaining.get(id));
      remaining.delete(id);
    }
  }
  for (const report of remaining.values()) ordered.push(report);
  return ordered;
}

function ReportsPanel({ area, title, reports, comingLater, onNavigate, favouriteIds, onToggleFavourite }) {
  const [favourites, toggleFavourite] = useFavourites(favouriteIds, onToggleFavourite);
  const ordered = orderedReportsFor(area, reports);
  return (
    <section className="area-panel area-reports-panel" aria-label={`${title} reports`}>
      <div className="area-panel-head">
        <h2>{title} reports</h2>
        <button type="button" className="area-text-link" onClick={() => onNavigate('reports')}>
          Reports <AreaIcon name="right" />
        </button>
      </div>
      {ordered.length > 0 ? (
        <div className="area-report-grid">
          {ordered.map((report) => {
            const pinned = favourites.has(report.id);
            return (
              <div className="area-report-row" key={report.id}>
                <button type="button" className="area-report-open" onClick={() => onNavigate(report.id)}>
                  <span className="area-report-icon"><AreaIcon name={area.svgIcon} /></span>
                  <span className="area-report-copy">
                    <strong>{report.title}</strong>{' '}
                    {REPORT_QUESTIONS[report.id] && <small>{REPORT_QUESTIONS[report.id]}</small>}
                    <span className="area-sr">Open {report.title} report</span>
                  </span>
                  <AreaIcon name="right" />
                </button>
                <button type="button" className={`area-star${pinned ? ' starred' : ''}`}
                  aria-pressed={pinned} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${report.title}`}
                  title={`${pinned ? 'Unpin' : 'Pin'} ${report.title}`} onClick={() => toggleFavourite(report.id)}>
                  <AreaIcon name="star" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="area-state">No authorised reports are available for this area.</p>
      )}
      {Array.isArray(comingLater) && comingLater.length > 0 && (
        <details className="area-coming-later">
          <summary>Coming later ({comingLater.length})</summary>
          <div className="area-report-grid">
            {comingLater.map((entry) => {
              const detail = upcoming.find((candidate) => candidate.id === entry.id)?.description ?? '';
              return (
                <div className="area-report-row" key={entry.id}>
                  <button type="button" className="area-report-open" onClick={() => onNavigate(entry.id)}>
                    <span className="area-report-copy">
                      <strong>{entry.title}</strong>{' '}
                      {detail && <small>{detail}</small>}
                      <span className="area-sr">Open upcoming destination — {entry.title}</span>
                    </span>
                    <span className="area-badge">Coming later</span>
                  </button>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
}

function coverageRow(read, result, hasScope) {
  if (!hasScope) return { status: 'Awaiting scope', detail: 'Choose a scope to load this source.', tone: '' };
  if (!result) return { status: 'Loading', detail: 'Request in progress or not requested yet.', tone: '' };
  if (result.status === 'error') {
    const kind = classifyError(result.error);
    if (kind === 'not-published') return { status: 'Not published', detail: 'Missing publication is not an empty result and does not mean zero.', tone: 'warn' };
    if (kind === 'limit') return { status: 'Limit reached', detail: 'Supplier-class breakdown is too large for these dates; open Spend by supplier class to narrow dates.', tone: 'warn' };
    if (kind === 'version-changed') return { status: 'Version changed', detail: 'Previous values withheld; refresh to recover.', tone: 'warn' };
    if (kind === 'unavailable') return { status: 'Unavailable', detail: 'This summary is not published yet.', tone: 'warn' };
    return { status: 'Error', detail: `${safeServiceMessage(result.error, 'The service could not be loaded')}.`, tone: 'warn' };
  }
  const meta = result.payload?.meta ?? {};
  const detail = footnoteText(meta, read.asOfLabel ?? 'Loaded', null);
  if (meta.readiness === 'wrong-period') {
    return {
      status: 'Outside coverage',
      detail: detail || 'The selected dates are outside the published coverage window.',
      tone: 'warn',
    };
  }
  if (meta.readiness === 'no-data') {
    return {
      status: 'No data',
      detail: detail || 'The service published no rows for this selection.',
      tone: 'warn',
    };
  }
  return {
    status: meta.readiness === 'partial' ? 'Partial' : 'Ready',
    detail: detail || 'No coverage metadata returned.',
    tone: meta.readiness === 'partial' ? 'warn' : 'good',
  };
}

function CoveragePanel({ area, title, results, hasScope }) {
  const reads = Array.isArray(area.reads) ? area.reads : [];
  return (
    <section id="area-coverage" className="area-panel area-coverage" aria-label={`${title} coverage`} tabIndex={-1}>
      <div className="area-panel-head"><h2>Coverage</h2></div>
      <p className="area-panel-desc">Each source keeps its own version, coverage window and publication state; there is no single snapshot across them.</p>
      <ul className="area-coverage-list">
        {reads.map((read) => {
          const row = coverageRow(read, results[read.call], hasScope);
          return (
            <li className="area-coverage-row" key={read.call}>
              <span className="area-coverage-source">{read.label}</span>
              <span className={`area-badge ${row.tone}`.trim()}>{row.status}</span>
              <span className="area-coverage-detail">{row.detail}</span>
            </li>
          );
        })}
      </ul>
      <p className="area-footnote">Company code currency · read only and subject to reconciliation.</p>
    </section>
  );
}

// --- area dashboards -----------------------------------------------------------------------

function ProcurementDashboard({ area, results, hasScope, view, reports, onNavigate, onRetry }) {
  const format = useAreaFormat();
  const [selectedGroup, setSelectedGroup] = useState(null);
  const openerRef = useRef(null);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const resultFor = (call) => results[call];
  const counts = resultFor('po-counts-companies');
  const commitment = resultFor('committed-summary');
  const openCommit = resultFor('open-commitment-summary');
  const ageing = resultFor('commitment-ageing');

  const countRows = counts?.status === 'ready' ? counts.payload.rows : [];
  const countItems = countRows.map((row) => ({
    value: countLabel(format, row.po_headers),
    unit: 'orders',
    label: joinLabel(row.company_code, `${countLabel(format, row.po_lines)} lines`,
      row.date_from && row.date_to ? `coverage ${datedText(row.date_from)} to ${datedText(row.date_to)}` : null),
  }));
  const countState = panelState({ hasScope, result: counts, count: countItems.length });

  const ageingRows = ageing?.status === 'ready' ? ageing.payload.rows : [];
  const ageingMeta = ageing?.status === 'ready' ? ageing.payload.meta : null;
  const over90Rows = ageingRows.filter((row) => {
    const match = /^(\d+)\+$/.exec(String(row.bucket ?? ''));
    return match ? BigInt(match[1]) > 90n : false;
  });
  const over90Items = over90Rows.map((row) => ({
    value: countLabel(format, row.lines),
    unit: 'lines',
    label: joinLabel(row.company_code, basisLabel(row.basis), row.currency, row.bucket,
      `open ${amountLabel(format, row.open_commitment, row.currency)}`),
  }));
  const over90State = panelState({ hasScope, result: ageing, count: over90Items.length });

  const selectedCompanies = parseCompanyCodes(view?.companies).codes;
  const companyRows = procurementCompanyRows({
    poCounts: counts, committed: commitment, openCommitment: openCommit, selectedCompanies,
  });
  const companyTableState = procurementTableState({
    hasScope, poCounts: counts, committed: commitment, openCommitment: openCommit, rows: companyRows,
  });

  const descriptors = {
    committed: { label: 'Committed', reportId: 'committed', call: 'committed-summary', kind: 'summary', definitionId: 'committed' },
    openCommit: { label: 'Open commitment', reportId: 'open-commitment', call: 'open-commitment-summary', kind: 'summary', definitionId: 'open-commitment' },
    poChart: { title: 'PO headers by company', reportId: 'po-counts', call: 'po-counts-companies', kind: 'entityCurrency', field: 'po_headers', valueKind: 'count', definitionId: 'po-counts' },
    committedChart: { title: 'Committed by currency', reportId: 'committed', call: 'committed-summary', kind: 'summaryCurrency', featured: false, definitionId: 'committed' },
    openChart: { title: 'Open commitment by currency', reportId: 'open-commitment', call: 'open-commitment-summary', kind: 'summaryCurrency', definitionId: 'open-commitment' },
  };

  const monthly = area.unavailable?.find((item) => item.title === 'Monthly PO activity');
  const statusMix = area.unavailable?.find((item) => item.title === 'PO status mix');

  function openLines(group, event) {
    openerRef.current = event?.currentTarget ?? null;
    const version = Number.isSafeInteger(group.version) ? group.version : ageingMeta?.version;
    const key = encodeGroupKey({
      measure: 'commitment-ageing',
      company_code: String(group.company_code ?? ''),
      basis: String(group.basis ?? ''),
      currency: String(group.currency ?? ''),
      category: String(group.category ?? ''),
      bucket: String(group.bucket ?? ''),
      version,
    });
    setSelectedGroup({ key, row: group, version });
  }

  function closeLines() {
    setSelectedGroup(null);
    requestAnimationFrame(() => {
      if (openerRef.current instanceof HTMLElement && openerRef.current.isConnected) openerRef.current.focus();
    });
  }

  return (
    <>
      <section className="area-cards" aria-label="Procurement indicators">
        <MetricCard label="Orders placed" icon="orders" primary state={countState} items={countItems}
          result={counts} hasScope={hasScope} reportId="po-counts"
          reportTitle={titleFor('po-counts', 'PO counts')} onNavigate={onNavigate} onRetry={onRetry}
          extraNote="Counts only, no amounts · published coverage dates shown; dashboard dates do not filter this read." />
        <MetricCard label="Still open" icon="clock"
          customUnavailable="Open-order counts are not published. Their value is in the Open Commitment report."
          reportId="open-commitment" reportTitle={titleFor('open-commitment', 'Open Commitment')}
          onNavigate={onNavigate} />
        <MetricCard label="Overdue orders" icon="alert"
          customUnavailable="No published overdue-order count. Delivery dates are not published; published lifecycle statuses stay independent in PO Overview."
          reportId="po-overview" reportTitle={titleFor('po-overview', 'PO Overview')}
          onNavigate={onNavigate} />
        <MetricCard label="Over 90 days" icon="layers" state={over90State} items={over90Items}
          result={ageing} hasScope={hasScope} reportId="commitment-ageing"
          reportTitle={titleFor('commitment-ageing', 'Commitment Ageing')} onNavigate={onNavigate} onRetry={onRetry}
          extraNote={ageingMeta?.asOf ? `Business-date snapshot ${datedText(ageingMeta.asOf)} · published 91+ bucket from PO document date, not a missed delivery date.` : 'Published 91+ bucket from PO document date, not a missed delivery date.'} />
      </section>

      {/* The Currency column identifies each company's ISO; amounts still keep
          the shared formatter's ISO prefix so every cell remains self-describing
          in mixed-currency tables and in copied/screen-reader text. */}
      <CompanyHierarchy
        mode="procurement"
        title="Purchase commitments"
        subtitle="PO counts use their own publication coverage dates; Committed applies the dashboard dates; Open commitment is a separate snapshot. Amounts stay in company currency."
        periodLabel={view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'Coverage dates shown with each figure'}
        rows={companyRows}
        state={companyTableState}
        reason={companyTableState === 'error' ? 'The procurement summary reads could not be loaded. Retry or open the report.' : companyTableState === 'unpublished' ? 'No procurement publication is available for this selection.' : undefined}
        hint="No cross-currency total or ranking; each company keeps its own ISO currency."
        source={{ id: 'published purchase orders, commitments and open commitment' }}
        onRetry={onRetry}
        formatValue={format.formatValue}
        formatExact={format.formatExact}
        onDrill={(payload) => onNavigate(payload?.reportId ?? 'po-counts')}
        footnote="PO counts, Committed and Open commitment keep their own versions and dates. Open commitment is an as-of snapshot and is never added to Committed. No cross-currency total or ranking; each company keeps its own ISO currency."
      />

      <div className="area-charts">
        <UnavailablePanel item={{ title: monthly?.title ?? 'Monthly PO activity', reason: monthly?.reason ?? 'No monthly purchase-order series is published.' }} />
        <UnavailablePanel item={{ title: statusMix?.title ?? 'PO status mix', reason: statusMix?.reason ?? 'No mutually exclusive PO status measure is published.' }} />
      </div>

      <div className="area-figure-grid">
        <HeadlinePanel descriptor={descriptors.committed} result={commitment} hasScope={hasScope}
          reportTitle={titleFor('committed', 'Committed')} onNavigate={onNavigate} onRetry={onRetry} />
        <HeadlinePanel descriptor={descriptors.openCommit} result={openCommit} hasScope={hasScope}
          reportTitle={titleFor('open-commitment', 'Open Commitment')} onNavigate={onNavigate} onRetry={onRetry} />
      </div>

      <div className="area-charts-grid two">
        <ChartPanel descriptor={descriptors.poChart} result={counts} hasScope={hasScope}
          reportTitle={titleFor('po-counts', 'PO counts')} onNavigate={onNavigate} onRetry={onRetry} />
        <ChartPanel descriptor={descriptors.committedChart} result={commitment} hasScope={hasScope}
          reportTitle={titleFor('committed', 'Committed')} onNavigate={onNavigate} onRetry={onRetry} />
        <ChartPanel descriptor={descriptors.openChart} result={openCommit} hasScope={hasScope}
          reportTitle={titleFor('open-commitment', 'Open Commitment')} onNavigate={onNavigate} onRetry={onRetry} />
      </div>

      <section className="area-panel" aria-label="Open commitments by age">
        <div className="area-panel-head">
          <div>
            <h2>Open commitments by age</h2>
            <p className="area-panel-sub">Published commitment-ageing groups as returned. Select a group to page through its published line list.</p>
          </div>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('commitment-ageing')}
            aria-label={`Open report — the ${titleFor('commitment-ageing', 'Commitment Ageing')} report`}>
            Open report <AreaIcon name="right" />
          </button>
        </div>
        <p className="area-ageing-note">Age is whole days from the PO document date to the published business date snapshot; an old PO is not inherently overdue and this is not a missed delivery date. The as-of open snapshot can include orders outside any selected transaction date range. Buckets, bases and currencies stay separate; no group total is shown. The published buckets end at 91+, so 91–180 and 181+ paths are not published. Line lists show the published fields only: PO item text, supplier, status, quantities and invoice/receipt history are not published here.</p>
        {panelState({ hasScope, result: ageing, count: ageingRows.length }) === 'ready' ? (
          <>
            <div className="area-table-wrap" role="region" aria-label="Commitment ageing groups" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Published commitment-ageing groups by company, basis, currency, category and age bucket as returned</caption>
                <thead>
                  <tr>
                    <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
                    <th scope="col">Category</th><th scope="col">Bucket</th>
                    <th scope="col">Open commitment</th><th scope="col">Lines</th><th scope="col">Line list</th>
                  </tr>
                </thead>
                <tbody>
                  {ageingRows.map((row, index) => {
                    const groupVersion = Number.isSafeInteger(row.version) ? row.version : ageingMeta?.version;
                    const canOpen = Boolean(row.company_code && row.basis && row.currency && row.category && row.bucket && groupVersion);
                    return (
                      <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}|${index}`}>
                        <th scope="row">{valueText(row.company_code)}</th>
                        <td>{valueText(row.basis)}</td>
                        <td>{valueText(row.currency)}</td>
                        <td>{valueText(row.category)}</td>
                        <td>{valueText(row.bucket)}</td>
                        <td className="amount"><Money value={row.open_commitment} iso={row.currency} /></td>
                        <td className="amount"><CountValue value={row.lines} /></td>
                        <td>
                          {canOpen ? (
                            <button type="button" className="area-link-btn"
                              aria-label={`View lines for ${row.company_code} ${row.basis} ${row.currency} ${row.category} ${row.bucket}`}
                              onClick={(event) => openLines(row, event)}>
                              View lines
                            </button>
                          ) : <span className="area-state">Line list unavailable</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="area-footnote">{footnoteText(ageingMeta, 'Business date', 'Source: published commitment ageing')}</p>
            <HowCalculated descriptor={{ definitionId: 'commitment-ageing' }} />
          </>
        ) : (
          <StatePanel state={panelState({ hasScope, result: ageing, count: ageingRows.length })}
            label="Open commitments by age" error={ageing?.error} meta={ageing?.payload?.meta} onRetry={onRetry} />
        )}
      </section>

      {selectedGroup && (
        <AgedLinesDrawer group={selectedGroup} companies={view.companies} onClose={closeLines} onRetry={onRetry} />
      )}
    </>
  );
}

function AgedLinesDrawer({ group, companies, onClose, onRetry }) {
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ loading: true, data: null, error: null, loadedPage: null });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog?.open) return;
      const action = resolveTabTarget(dialog, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) action.target.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const decoded = group.key ? decodeGroupKey(group.key) : null;
    if (!decoded) {
      setState({ loading: false, data: null, error: Object.assign(
        new Error('This ageing group is not available for the selected company scope.'), { status: 404 },
      ), loadedPage: null });
      return undefined;
    }
    const controller = new AbortController();
    // Keep the previous loaded page on screen while the next page is read, so
    // the page label and row range never describe rows that have not arrived.
    setState((previous) => ({ loading: true, data: previous.data, error: null, loadedPage: previous.loadedPage }));
    const skip = page * AGE_LINE_PAGE;
    const url = `odata/v4/po-ageing/detail(companies=${text(companies)},group=${text(group.key)},expected_version=${decoded.version},skip=${skip},top=${AGE_LINE_PAGE})`;
    fetch(url, { signal: controller.signal }).then(async (response) => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      if (!controller.signal.aborted) setState({ loading: false, data: body, error: null, loadedPage: page });
    }).catch((error) => {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      setState({ loading: false, data: null, error, loadedPage: null });
    });
    return () => controller.abort();
  }, [group.key, companies, group.version, page, reload]);

  const row = group.row ?? {};
  const data = state.data;
  const errorKind = state.error ? classifyError(state.error) : null;
  const total = Number.isFinite(data?.total_lines) ? data.total_lines : (data?.rows?.length ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / AGE_LINE_PAGE));
  const currentPage = Math.min(Math.max(0, state.loadedPage ?? page), pageCount - 1);
  const start = total === 0 ? 0 : currentPage * AGE_LINE_PAGE + 1;
  const end = Math.min(total, (currentPage + 1) * AGE_LINE_PAGE);
  const format = useAreaFormat();

  return (
    <dialog ref={dialogRef} className="area-drawer" aria-labelledby="area-ageing-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="area-drawer-head">
        <h2 id="area-ageing-title" ref={headingRef} tabIndex={-1}>Commitment ageing lines · {valueText(row.company_code)} · {valueText(row.bucket)}</h2>
        <button type="button" className="area-drawer-close" aria-label="Close" onClick={onClose}>
          <AreaIcon name="close" />
        </button>
      </div>
      <div className="area-drawer-body">
        <dl className="area-drawer-facts">
          <div><dt>Company</dt><dd>{valueText(row.company_code)}{data?.company_name ? ` · ${valueText(data.company_name)}` : ''}</dd></div>
          <div><dt>Basis</dt><dd>{valueText(row.basis)}</dd></div>
          <div><dt>Currency</dt><dd>{valueText(row.currency)}</dd></div>
          <div><dt>Category</dt><dd>{valueText(row.category)}</dd></div>
          <div><dt>Age bucket</dt><dd>{valueText(row.bucket)}</dd></div>
          <div><dt>Open commitment</dt><dd><Money value={data?.open_commitment ?? row.open_commitment} iso={data?.currency ?? row.currency} /></dd></div>
          <div><dt>Lines in group</dt><dd><CountValue value={data?.lines ?? row.lines} /></dd></div>
          <div><dt>As of</dt><dd>{datedText(valueText(data?.as_of))}</dd></div>
          <div><dt>Version</dt><dd>{valueText(data?.version ?? group.version)}</dd></div>
        </dl>
        <p className="area-ageing-note">Shows the published commitment-ageing line list for this group only. PO item text, supplier, status, quantities, ordered value and invoice/receipt history are not published in this data; nothing is inferred. Supplier and 91–180 / 181+ filters are therefore not offered here.</p>
        {state.error && (
          <p role={errorKind === 'version-changed' || errorKind === 'error' ? 'alert' : 'status'} className="area-state area-state-error">
            {errorKind === 'version-changed'
              ? 'A newer snapshot is available, so the previous lines are withheld. Refresh the groups to load the current version.'
              : errorKind === 'not-published'
                ? '— Not published yet. No published line list is available for this group.'
                : errorKind === 'unavailable' || state.error?.status === 404
                  ? 'This ageing group is not available for the selected company scope.'
                  : failureMessageFor(state.error, 'Ageing lines')}
            {errorKind === 'version-changed' && (
              <button type="button" className="area-mini-btn"
                onClick={() => { onRetry?.(); onClose(); }}>Refresh groups</button>
            )}
            {errorKind !== 'version-changed' && errorKind !== 'not-published'
              && errorKind !== 'unavailable' && state.error?.status !== 404 && (
              <button type="button" className="area-mini-btn" onClick={() => setReload((value) => value + 1)}>Retry lines</button>
            )}
          </p>
        )}
        {state.loading && <p role="status" className="area-state"><span className="area-spinner" aria-hidden="true" />Loading ageing lines…</p>}
        {data && (
          <>
            <div className="area-pager" role="group" aria-label="Ageing line pages">
              <button type="button" className="area-mini-btn" disabled={state.loading || currentPage === 0}
                onClick={() => setPage(currentPage - 1)}>Previous page</button>
              <span>Page {currentPage + 1} of {pageCount} · lines {countLabel(format, start)}–{countLabel(format, end)} of {countLabel(format, total)}</span>
              <button type="button" className="area-mini-btn" disabled={state.loading || currentPage >= pageCount - 1}
                onClick={() => setPage(currentPage + 1)}>Next page</button>
            </div>
            {data.rows?.length ? (
              <div className="area-table-wrap" role="region" aria-label="Ageing line list" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">Published commitment-ageing lines matching this group, with exact open document and local amounts</caption>
                  <thead>
                    <tr>
                      <th scope="col">Document</th><th scope="col">Line</th><th scope="col">Document date</th>
                      <th scope="col">Age days</th><th scope="col">Open document</th><th scope="col">Document currency</th>
                      <th scope="col">Open local</th><th scope="col">Local currency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((line) => (
                      <tr key={`${line.document_key}|${line.line_key}`}>
                        <td>{valueText(line.document_key)}</td>
                        <td>{valueText(line.line_key)}</td>
                        <td>{datedText(valueText(line.document_date))}</td>
                        <td className="amount"><CountValue value={line.age_days} /></td>
                        <td className="amount"><Money value={line.open_document} iso={line.currency_document} /></td>
                        <td>{valueText(line.currency_document)}</td>
                        <td className="amount"><Money value={line.open_local} iso={line.currency_local} /></td>
                        <td>{valueText(line.currency_local)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p role="status" className="area-state">No matching published lines were returned for this group. Absence is not shown as zero.</p>
            )}
            <p className="area-footnote">{footnoteText({
              version: data.version,
              asOf: data.coverage?.business_date ?? data.as_of,
              note: joinLabel(
                data.coverage?.time_zone ? `Time zone ${data.coverage.time_zone}` : null,
                data.coverage?.metric_revision ? `Metric revision ${data.coverage.metric_revision}` : null,
                data.coverage?.included_lines !== undefined ? `Included lines ${data.coverage.included_lines}` : null,
                data.coverage?.lines_outside_window !== undefined ? `Outside window ${data.coverage.lines_outside_window}` : null,
                data.coverage?.lines_truncated ? 'Published line list capped' : null,
              ),
            }, 'Business date', 'Source: published PO ageing')}</p>
          </>
        )}
      </div>
      <div className="area-drawer-foot">
        <button type="button" className="area-mini-btn" onClick={onClose}>Back to commitments</button>
        <span className="area-state">Document and line keys stay in the table body only.</span>
      </div>
    </dialog>
  );
}

// Payables -----------------------------------------------------------------------------------

function groupSummaryRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.company_code ?? ''}|${row.basis ?? ''}|${row.currency ?? ''}`;
    if (!groups.has(key)) groups.set(key, { company_code: row.company_code, basis: row.basis, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

const originClass = (origin) => {
  if (origin === 'PO') return 's0';
  if (origin === 'NON_PO') return 's1';
  return 's2';
};
const originDot = (origin) => (origin === 'PO' ? 'var(--ap-c1)' : origin === 'NON_PO' ? 'var(--ap-c2)' : 'var(--ap-c4)');

function PayablesDashboard({
  area, results, hasScope, view, reports, onNavigate, onRetry, groupEur = false, onGroupEurChange,
  eurRateType = null, eurRateChanged = false, numberPreferences, eurProbe,
}) {
  const format = useAreaFormat();
  const probeError = eurProbe?.error?.code === 'SourceNotPublished' ? EUR_NOTHING_PUBLISHED : eurProbe?.error ?? null;
  const resultFor = (call) => results[call];
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const invoiced = resultFor('invoiced-summary');
  const unresolved = resultFor('incomplete-origin');
  const rows = invoiced?.status === 'ready' ? summaryRowsFor(invoiced.payload, {}) : [];
  const groups = groupSummaryRows(rows);
  const originState = panelState({ hasScope, result: invoiced, count: rows.length });
  const invoicedDescriptor = { definitionId: 'invoiced', source: 'Source: published invoices' };

  function openSlice(id, slice, fallback) {
    const serialized = serializeSlice(slice);
    if (!serialized) { onNavigate(fallback ?? id); return; }
    window.location.hash = `#/report/${id}/rows?slice=${encodeURIComponent(serialized)}`;
  }

  const unresolvedRows = unresolved?.status === 'ready' ? unresolved.payload.rows : [];
  const unresolvedMissing = unresolvedRows.filter((row) => typeof row.missing_origins === 'string' && row.missing_origins.trim() !== '');
  const unresolvedState = panelState({ hasScope, result: unresolved, count: unresolvedRows.length });
  const unresolvedEurRefusal = Boolean(groupEur && unresolved?.status === 'error' && eurRefused(unresolved.error));
  const originRateType = eurRateType ?? eurProbe.rateType ?? null;

  return (
    <>
      <div className="area-charts">
        <section className="area-panel" aria-label="Invoice origin">
          <div className="area-panel-head">
            <div>
              <h2>Invoice origin</h2>
              <p className="area-panel-sub">Invoiced · invoice posting date · dashboard dates applied · all selected companies · origins and exact amounts as returned · select an origin to open the supported Invoiced rows slice.</p>
            </div>
            <button type="button" className="area-link-btn" onClick={() => onNavigate('invoiced')}
              aria-label={`Open report — the ${titleFor('invoiced', 'Invoiced')} report`}>
              Open report <AreaIcon name="right" />
            </button>
          </div>
          <div className="area-origin-list">
            {originState === 'ready' ? (
              groups.map((group) => {
                  const widths = shareWidths(group.rows.map((row) => row.total));
                  return (
                    <div className="area-origin-group" key={`${group.company_code}|${group.basis}|${group.currency}`}>
                      <p className="area-origin-group-title">{joinLabel(group.company_code, basisLabel(group.basis), group.currency)}</p>
                      {widths.some((width) => width > 0) && (
                        <div className="area-origin-band" role="group" aria-label={`Invoice origin proportion for ${joinLabel(group.company_code, basisLabel(group.basis), group.currency)}`}>
                          {group.rows.map((row, index) => (
                            widths[index] > 0 && (
                              <button type="button" key={`${row.origin}|${index}`}
                                className={`area-origin-segment ${originClass(row.origin)}`}
                                style={{ width: `${widths[index]}%` }}
                                title={`${originTitle(row.origin)}: ${amountLabel(format, row.total, row.currency)} · ${countLabel(format, row.lines)} lines`}
                                aria-label={`Open Invoiced rows for ${originTitle(row.origin)} (${amountLabel(format, row.total, row.currency)}, ${countLabel(format, row.lines)} lines)`}
                                onClick={() => openSlice('invoiced', {
                                  company: group.company_code, basis: group.basis, currency: group.currency, origin: row.origin,
                                })} />
                            )
                          ))}
                        </div>
                      )}
                      <div className="area-legend">
                        {group.rows.map((row, index) => (
                          <button type="button" className="area-legend-row" key={`${row.origin}|${index}`}
                            title={format.amountExact(row.total, { iso: row.currency, mixed: true })}
                            onClick={() => openSlice('invoiced', {
                              company: group.company_code, basis: group.basis, currency: group.currency, origin: row.origin,
                            })}>
                            <span className="area-dot" style={{ background: originDot(row.origin) }} aria-hidden="true" />
                            <span><strong>{originTitle(row.origin)}</strong> · {amountLabel(format, row.total, row.currency)}</span>
                            <b>{countLabel(format, row.lines)} lines</b>
                            <small>{joinLabel(group.company_code, basisLabel(group.basis), group.currency)}</small>
                            <span className="area-sr">Open the Invoiced report rows for this origin.</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
            ) : (
              <StatePanel state={originState} label="Invoice origin" error={invoiced?.error} meta={invoiced?.payload?.meta} onRetry={onRetry} />
            )}
            <div className="area-origin-group">
              <p className="area-origin-group-title">Origin unresolved</p>
              <IncompleteOriginEurControl groupEur={groupEur} onGroupEurChange={onGroupEurChange}
                available={eurProbe.ready} loading={eurProbe.loading}
                error={unresolvedEurRefusal ? unresolved.error : probeError} rateType={originRateType}
                rateChanged={eurRateChanged} showBack={groupEur && Boolean(unresolved?.error)} />
              {groupEur && unresolvedEurRefusal ? (
                <p role="status" className="area-state">
                  <strong>{eurReason(unresolved.error)}.</strong> No figure is shown in Group EUR. Choose Company
                  currency to see the incomplete-origin groups of this check.
                </p>
              ) : unresolvedState === 'ready' ? (
                unresolvedMissing.length > 0 ? (
                  <>
                    {groupEur ? (
                      <OriginEurTable rows={unresolvedMissing} preferences={numberPreferences} />
                    ) : unresolvedMissing.map((row, index) => (
                      <p className="area-state" key={`${row.company_code}|${row.basis}|${row.currency}|${index}`}>
                        <span className="area-badge warn">Unresolved</span>{' '}
                        {joinLabel(row.company_code, basisLabel(row.basis), row.currency)} · missing required origin: {String(row.missing_origins).split(',').map((value) => originLabel(value.trim())).join(', ')}. No invoice share is published for an unresolved group.
                      </p>
                    ))}
                    <button type="button" className="area-link-btn" onClick={() => onNavigate('needs')}>
                      Review unresolved origins in Action centre <AreaIcon name="right" />
                    </button>
                  </>
                ) : (
                  <p className="area-state">No unresolved origin groups were returned for this scope.</p>
                )
              ) : (
                <StatePanel state={unresolvedState} label="Unresolved origins" error={unresolved?.error} meta={unresolved?.payload?.meta} onRetry={onRetry} />
              )}
              <p className="area-ageing-note">{groupEur
                ? 'Group EUR incomplete-origin groups come from the server, which converts and adds the lines; a missing origin and a line without a rate are never shown as zero or a rate of one. Each row is one company that lacks a required origin. Incomplete-origin evidence is reviewed in the Action centre; no separate unresolved-origin report route is published.'
                : 'Unresolved origins come from published incomplete-origin groups where a required origin is absent; no amount is shown as zero and no percentage is derived in the browser. Incomplete-origin evidence is reviewed in the Action centre; no separate unresolved-origin report route is published.'}</p>
            </div>
          </div>
          {originState === 'ready' && <p className="area-footnote">{panelFootnote(invoicedDescriptor, invoiced.payload)}</p>}
          {originState === 'ready' && <HowCalculated descriptor={invoicedDescriptor} />}
        </section>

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
                aria-label={`Open report — the ${titleFor('payables-ageing', 'Payables Ageing')} report`}>
                Open report <AreaIcon name="right" />
              </button>
            </div>
            <div className="area-stat-row">
              <span className="area-stat-label"><strong>Processing time</strong><br />Invoice lag with unscored ambiguous invoices counted separately</span>
              <button type="button" className="area-link-btn" onClick={() => onNavigate('invoice-timing')}
                aria-label={`Open report — the ${titleFor('invoice-timing', 'Invoice Timing')} report`}>
                Open report <AreaIcon name="right" />
              </button>
            </div>
          </div>
          <HeadlinePanel bare descriptor={{ label: 'Paid', reportId: 'paid', call: 'paid-summary', kind: 'summary', definitionId: 'paid' }}
            result={resultFor('paid-summary')} hasScope={hasScope}
            reportTitle={titleFor('paid', 'Paid')} onNavigate={onNavigate} onRetry={onRetry} />
        </section>
      </div>

      <PoInvoiceTrend result={resultFor('fiscal-periods')} hasScope={hasScope} view={view}
        reportTitle={titleFor('fiscal-trend', 'Fiscal Trend')} onNavigate={onNavigate} onRetry={onRetry} onOpenRows={openSlice} />

      <div className="area-charts-grid two">
        <AgeingBucketsPanel descriptor={{
          label: 'Invoice ageing by bucket', reportId: 'payables-ageing', call: 'ageing-buckets',
          kind: 'ageingBuckets', definitionId: 'payables-ageing', source: 'Source: published payables ageing',
        }} result={resultFor('ageing-buckets')} hasScope={hasScope}
          reportTitle={titleFor('payables-ageing', 'Payables Ageing')} onNavigate={onNavigate} onRetry={onRetry} />
        <SupportingPanel descriptor={{
          label: 'Invoice timing coverage', reportId: 'invoice-timing', call: 'timing-coverage',
          definitionId: 'invoice-timing', asOfLabel: 'As of', source: 'Source: published invoice timing',
          metrics: [
            { label: 'Source invoices', field: 'source_invoice_count' },
            { label: 'Date-pair rows', field: 'pair_rows' },
            { label: 'Ambiguous (unscored)', field: 'ambiguous_invoices' },
          ],
        }} result={resultFor('timing-coverage')} hasScope={hasScope}
          reportTitle={titleFor('invoice-timing', 'Invoice Timing')} onNavigate={onNavigate} onRetry={onRetry} />
      </div>
    </>
  );
}

function WithheldTrend({ onNavigate, reportTitle }) {
  return (
    <>
      <p className="area-state" role="status"><strong>{TREND_WITHHELD_TITLE}.</strong> {TREND_WITHHELD_REASON} Select fewer companies to complete it.</p>
      <button type="button" className="area-link-btn" onClick={() => onNavigate('fiscal-trend')}
        aria-label={`Open report — the ${reportTitle} report`}>
        Open report <AreaIcon name="right" />
      </button>
    </>
  );
}

const NO_ROWS = [];

// Why a company's chart is not drawn yet.
function TrendNotDrawn({ status, company, years, onNavigate, reportTitle }) {
  if (status === 'loading') return <p className="area-state" role="status">Loading the monthly figures…</p>;
  if (status === 'no-activity') return <p className="area-state" role="status">{noInvoicesText(years)} for {company}.</p>;
  if (status === 'unpublished') {
    return <p className="area-state" role="status"><strong>{TREND_WITHHELD_TITLE}.</strong> Monthly figures are not published for {company}.</p>;
  }
  return <WithheldTrend onNavigate={onNavigate} reportTitle={reportTitle} />;
}

// Rows read from the whole history are not the area's first page, and the chart still draws one year of them.
const trendFootnote = (meta, periods, source) => footnoteText(
  periods.whole ? { ...meta, note: 'Read from the complete history of the charted company; one fiscal year on one basis is charted' } : meta, 'Loaded', source);

function PoInvoiceTrend({ result, hasScope, view, reportTitle, onNavigate, onRetry, onOpenRows }) {
  const format = useAreaFormat();
  const [pickCompany, setPickCompany] = useState('');
  const [mode, setMode] = useState('bars');
  const rows = result?.status === 'ready' ? result.payload.rows : NO_ROWS;
  const chosen = useChosenCodes(view.companies, rows.length >= PAGE_TOP);
  const companies = [...new Set([...rows.map((row) => row.company_code), ...chosen].filter(Boolean))].sort();
  const singleScope = view.companies !== 'all' && String(view.companies).split(',').length === 1
    ? String(view.companies).split(',')[0] : '';
  const chosenCompany = pickCompany && companies.includes(pickCompany)
    ? pickCompany
    : (singleScope && companies.includes(singleScope) ? singleScope
      // AUD-65: open on a company that has PO-linked periods, not merely the first code.
      : (companies.find((code) => rows.some((row) => row.origin === 'PO' && row.company_code === code)) ?? companies[0] ?? ''));
  const periods = useCompanyPeriods(rows, PAGE_TOP, chosenCompany);
  const companyRows = periods.rows.filter((row) => row.origin === 'PO' && row.company_code === chosenCompany);
  const { companies: known } = useContext(CompanyCurrencyContext);
  const own = companyCurrency(known, chosenCompany);
  const ownRows = companyRows.filter((row) => row.currency === own);
  const first = newestYearFirst(companyBasisFirst(ownRows.length ? ownRows : companyRows))[0] ?? null;
  const sameGroup = (row) => first && row.basis === first.basis && row.currency === first.currency
    && row.fiscal_year === first.fiscal_year;
  const groupRows = first ? companyRows.filter(sameGroup) : [];
  const regularRows = groupRows.filter((row) => Number(row.fiscal_period) >= 1 && Number(row.fiscal_period) <= 12)
    .sort((left, right) => Number(left.fiscal_period) - Number(right.fiscal_period));
  const specialRows = groupRows.filter((row) => Number(row.fiscal_period) >= 13)
    .sort((left, right) => Number(left.fiscal_period) - Number(right.fiscal_period));
  const byPeriod = new Map(regularRows.map((row) => [Number(row.fiscal_period), row]));
  const periodNumbers = regularRows.map((row) => Number(row.fiscal_period));
  const minPeriod = periodNumbers.length ? Math.min(...periodNumbers) : 0;
  const maxPeriod = periodNumbers.length ? Math.max(...periodNumbers) : 0;
  const slots = [];
  for (let period = minPeriod; period <= maxPeriod; period += 1) {
    slots.push({ period, row: byPeriod.get(period) ?? null });
  }
  const state = panelState({ hasScope, result, count: rows.length });
  const headingId = 'area-po-trend-title';
  const labelOf = (row) => `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`;
  const rawAmounts = slots.map((slot) => (slot.row && isExactAmount(slot.row.total) ? String(slot.row.total) : null));
  let amountScale = 0;
  for (const value of rawAmounts) {
    if (value === null) continue;
    const fraction = value.split('.')[1]?.length ?? 0;
    if (fraction > amountScale) amountScale = fraction;
  }
  const exactAmounts = rawAmounts.map((value) => (value === null ? null : exactMagnitude(value, amountScale)));
  let maxPositive = 0n;
  let maxNegative = 0n;
  for (const amount of exactAmounts) {
    if (amount === null) continue;
    if (amount > maxPositive) maxPositive = amount;
    if (amount < 0n && -amount > maxNegative) maxNegative = -amount;
  }
  const span = maxPositive + maxNegative;
  const baselineY = span > 0n ? (Number((maxPositive * 10000n) / span) / 100) * 1.8 : 180;
  const signedPercents = exactAmounts.map((amount) => {
    if (amount === null) return null;
    if (span === 0n) return 0;
    const magnitude = amount < 0n ? -amount : amount;
    const percent = Number((magnitude * 10000n) / span) / 100;
    return amount < 0n ? -percent : percent;
  });
  const hasNegative = signedPercents.some((percent) => percent !== null && percent < 0);
  const hasUnavailable = slots.some((slot) => slot.row && !isExactAmount(slot.row.total));
  const points = slots.map((slot, index) => {
    const percent = signedPercents[index];
    if (!slot.row || percent === null) return null;
    const x = ((index + 0.5) * 660) / Math.max(1, slots.length);
    const y = baselineY - (percent / 100) * 180;
    return { x, y, row: slot.row, negative: percent < 0 };
  });
  const lineRuns = [];
  let currentRun = [];
  let currentNegative = null;
  for (const point of points) {
    if (!point) {
      if (currentRun.length) lineRuns.push({ negative: currentNegative, points: currentRun });
      currentRun = [];
      currentNegative = null;
      continue;
    }
    if (currentRun.length && point.negative !== currentNegative) {
      lineRuns.push({ negative: currentNegative, points: currentRun });
      currentRun = [];
    }
    if (!currentRun.length) currentNegative = point.negative;
    currentRun.push(point);
  }
  if (currentRun.length) lineRuns.push({ negative: currentNegative, points: currentRun });

  return (
    <section className="area-panel area-trend" aria-labelledby={headingId}>
      <div className="area-panel-head">
        <div>
          <h2 id={headingId}>PO invoice trend</h2>
          <p className="area-panel-sub">One company · PO-linked origins only (all origins stay in Invoice origin above) · company fiscal periods, not calendar months.</p>
        </div>
        {companies.length > 0 && (
          <label className="area-stat-label">
            <span className="area-sr">Invoice trend company</span>
            <select className="area-select" aria-label="Invoice trend company" value={chosenCompany}
              onChange={(event) => setPickCompany(event.target.value)}>
              {companies.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </label>
        )}
      </div>
      {state === 'ready' ? (
        periods.status !== 'complete' ? (
          <TrendNotDrawn status={periods.status} years={rows.map((row) => row.fiscal_year)} company={chosenCompany} onNavigate={onNavigate} reportTitle={reportTitle} />
        ) : !first ? (
          <p className="area-state"><strong>— No PO-linked fiscal-period rows returned.</strong> {chosenCompany ? `No rows with origin PO were returned for ${chosenCompany}.` : 'Choose a company scope to see its PO-linked trend.'} Other origins stay in the Fiscal Trend report.</p>
        ) : (
          <>
            <div className="area-panel-head">
              <p className="area-chart-unit">{joinLabel(chosenCompany, basisLabel(first.basis), 'PO', `amount in ${first.currency}`)}{first.fiscal_year ? ` · fiscal year ${first.fiscal_year}` : ''}</p>
              <div className="area-seg" role="group" aria-label="Trend display">
                <button type="button" aria-pressed={mode === 'bars'} onClick={() => setMode('bars')}>Bars</button>
                <button type="button" aria-pressed={mode === 'line'} onClick={() => setMode('line')}>Line</button>
              </div>
            </div>
            {slots.length > 0 && (
              <div className="area-trend-chart">
                <svg className="area-trend-svg" viewBox="0 0 660 180" preserveAspectRatio="none" aria-hidden="true">
                  {[0, 45, 90, 135, 180].map((y) => <line key={y} x1="0" x2="660" y1={y} y2={y} stroke="var(--ap-line)" strokeDasharray="4 4" />)}
                  <line x1="0" x2="660" y1={baselineY} y2={baselineY} stroke="var(--ap-line)" strokeWidth="1.5" />
                  {mode === 'bars' ? slots.map((slot, index) => {
                    const percent = signedPercents[index];
                    if (!slot.row || percent === null || percent === 0) return null;
                    const width = Math.min(46, 660 / Math.max(1, slots.length) * 0.55);
                    const x = ((index + 0.5) * 660) / Math.max(1, slots.length) - width / 2;
                    const height = Math.min(180, Math.max(2, (Math.abs(percent) / 100) * 180));
                    const y = percent < 0 ? Math.min(180 - height, baselineY) : Math.max(0, baselineY - height);
                    return <rect key={slot.period} className={percent < 0 ? 'negative' : undefined}
                      data-period={String(slot.period).padStart(2, '0')}
                      x={x} y={y} width={width} height={height} rx="4" fill="var(--ap-c1)" />;
                  }) : lineRuns.map((run, runIndex) => (
                    <g key={runIndex}>
                      {run.points.length > 1 && <polyline className={run.negative ? 'negative' : undefined} fill="none"
                        stroke="var(--ap-c1)" strokeWidth="3" points={run.points.map((point) => `${point.x},${point.y}`).join(' ')} />}
                      {run.points.map((point) => <circle key={point.row.fiscal_period} className={point.negative ? 'negative' : undefined}
                        cx={point.x} cy={point.y} r="4.4" fill="var(--ap-c1)" stroke="var(--ap-paper)" strokeWidth="2" />)}
                    </g>
                  ))}
                </svg>
              </div>
            )}
            {hasNegative && <p className="area-chart-note">Negative period totals are drawn in amber below the zero line; exact signed values are in the table below.</p>}
            {hasUnavailable && <p className="area-chart-note">Periods with an unavailable total are not drawn as bars or points and are never shown as zero.</p>}
            {/* One list of amounts, the table below: the strip under the chart only names each period and opens the report. */}
            <div className="area-trend-labels" role="group" aria-label="PO invoice trend periods">
              {slots.map((slot) => {
                const number = String(slot.period).padStart(2, '0');
                if (!slot.row) return <span className="area-trend-gap" key={`gap-${slot.period}`} aria-hidden="true">–</span>;
                const label = labelOf(slot.row);
                return (
                  <button type="button" className="area-trend-label" key={label}
                    title={`${label}: ${format.amountExact(slot.row.total, { iso: slot.row.currency, mixed: true })}`}
                    onClick={() => onNavigate('fiscal-trend')}
                    aria-label={`${label}: ${format.amountAccessible(slot.row.total, { iso: slot.row.currency, mixed: true })}. Open the ${reportTitle} report.`}>
                    <span className="area-sr">{label.slice(0, -number.length)}</span>{number}
                  </button>
                );
              })}
            </div>
            {slots.filter((slot) => !slot.row).map((slot) => (
              <p className="area-chart-note" key={slot.period}>Period {String(slot.period).padStart(2, '0')}: no published period (gap, not zero).</p>
            ))}
            <div className="area-table-wrap" role="region" aria-label="PO invoice trend exact periods" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Exact PO-linked fiscal-period totals for the selected company, basis, currency and fiscal year</caption>
                <thead>
                  <tr><th scope="col">Period</th><th scope="col" className="amount">Total</th><th scope="col">Currency</th><th scope="col" className="amount">Lines</th></tr>
                </thead>
                <tbody>
                  {[...regularRows, ...specialRows].map((row) => (
                    <tr key={`${row.fiscal_year}|${row.fiscal_period}`}>
                      <th scope="row">{labelOf(row)}{Number(row.fiscal_period) >= 13 ? ' (special period, no calendar date)' : ''}</th>
                      <td className="amount"><Money value={row.total} iso={row.currency} /></td>
                      <td>{valueText(row.currency)}</td>
                      <td className="amount"><CountValue value={row.lines} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {specialRows.length > 0 && <p className="area-chart-note">Special periods 13–16 have no calendar dates and are listed separately, never drawn as calendar months.</p>}
            {companyRows.some((row) => !sameGroup(row)) && <p className="area-chart-note">Only one basis, currency and fiscal-year group for {chosenCompany} is charted; the other groups are in the Fiscal Trend report.</p>}
            {view.from && view.to && (
              <p className="area-chart-note">View invoice rows opens the Invoiced report under the dashboard posting-date range {datedText(view.from)} to {datedText(view.to)}; the fiscal-period totals above ignore the dashboard date range.</p>
            )}
            <div className="area-panel-head">
              <button type="button" className="area-primary-btn"
                onClick={() => onOpenRows('invoiced', { company: chosenCompany, basis: first.basis, currency: first.currency, origin: 'PO' }, 'invoiced')}>
                View invoice rows <AreaIcon name="right" />
              </button>
              <button type="button" className="area-link-btn" onClick={() => onNavigate('fiscal-trend')}
                aria-label={`Open report — the ${reportTitle} report`}>
                Open report <AreaIcon name="right" />
              </button>
            </div>
            <p className="area-footnote">{trendFootnote(result.payload.meta, periods, 'Source: published fiscal periods')}</p>
            <HowCalculated descriptor={{ definitionId: 'fiscal-trend', how: 'Only PO-linked origins are charted in this trend; all origins are in the Invoiced origin panel. Missing fiscal periods inside the returned range are shown as gaps, never zeros, and special periods 13–16 are never drawn as calendar months.' }} />
          </>
        )
      ) : (
        state === 'not-published' && view.companies !== 'all' && quietCodes(result?.error, String(view.companies).split(',')).length === String(view.companies).split(',').length
          ? <p className="area-state">{noInvoicesText()} for {String(view.companies).split(',').join(', ')}.</p>
          : <StatePanel state={state} label="PO invoice trend" error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
    </section>
  );
}

// Projects & Margins -------------------------------------------------------------------------

function ProjectsDashboard({ area, results, reports, hasScope, onNavigate, onRetry }) {
  const result = results['dpc-groups'];
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const margin = area.unavailable?.find((item) => item.title === 'Project margin forecast');
  const review = area.unavailable?.find((item) => item.title === 'Projects to review');
  const descriptors = {
    certified: { label: 'Certified this period', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'certified_period', definitionId: 'down-payment-summary' },
    running: {
      label: 'Certified running total (separate from period measures)', reportId: 'down-payment-summary', call: 'dpc-groups',
      kind: 'entity', field: 'certified_running_total', definitionId: 'down-payment-summary',
      how: 'The certified running total runs from the fiscal-window start through the selected period end and is never added to Certified this period or any other period measure.',
    },
    still: { label: 'Still to pay', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'still_to_pay', definitionId: 'down-payment-summary' },
    retention: { label: 'Retention held', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'retention_held', definitionId: 'down-payment-summary' },
    certifiedChart: { title: 'Certified this period by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'certified_period', featured: true, definitionId: 'down-payment-summary' },
    stillChart: { title: 'Still to pay by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'still_to_pay', definitionId: 'down-payment-summary' },
    paidChart: { title: 'Paid by company (posted money)', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'paid', definitionId: 'down-payment-summary' },
  };
  const coverageRows = result?.status === 'ready' && Array.isArray(result.payload.coverageRows) ? result.payload.coverageRows : [];
  return (
    <>
      <div className="area-charts">
        <UnavailablePanel item={{ title: margin?.title ?? 'Project margin forecast', reason: margin?.reason ?? 'Project forecast margin is not published.' }} />
        <UnavailablePanel item={{ title: review?.title ?? 'Projects to review', reason: review?.reason ?? 'Project margin review measures are not published.' }} />
      </div>
      <section className="area-panel" aria-label="Subcontract payments">
        <div className="area-panel-head">
          <div>
            <h2>Subcontract payments</h2>
            <p className="area-panel-sub">FY2025 activity coverage · {REPORT_DEFINITIONS['down-payment-summary']} Paid is posted money, shown separately from chain requests. No FI totals are shown and no project margin or forecast is drawn.</p>
          </div>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('dpc-chain-list')}
            aria-label={`View chains — the ${titleFor('dpc-chain-list', 'Down Payment Chain List')} report`}>
            View chains <AreaIcon name="right" />
          </button>
        </div>
        <div className="area-figure-grid">
          <HeadlinePanel descriptor={descriptors.certified} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
          <HeadlinePanel descriptor={descriptors.running} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
          <HeadlinePanel descriptor={descriptors.still} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
          <HeadlinePanel descriptor={descriptors.retention} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
        </div>
        {coverageRows.length > 0 && (
          <>
          <h3 className="area-subhead">FY2025 activity coverage</h3>
          <div className="area-table-wrap" role="region" aria-label="Down payment chains coverage" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
            <table className="area-table">
              <caption className="area-sr">Down Payment Chains FY2025 activity source coverage: period and running-total windows by company</caption>
              <thead>
                <tr>
                  <th scope="col">Company</th><th scope="col">Period from</th><th scope="col">Period through</th>
                  <th scope="col">Running from</th><th scope="col">Running through</th><th scope="col">Chains</th>
                  <th scope="col">Documents</th><th scope="col">Segments</th>
                </tr>
              </thead>
              <tbody>
                {coverageRows.map((row) => (
                  <tr key={row.company_code}>
                    <th scope="row">{valueText(row.company_code)}</th>
                    <td>{datedText(valueText(row.period_from))}</td><td>{datedText(valueText(row.period_through))}</td>
                    <td>{datedText(valueText(row.running_from))}</td><td>{datedText(valueText(row.running_through))}</td>
                    <td className="amount"><CountValue value={row.chain_rows} /></td>
                    <td className="amount"><CountValue value={row.document_rows} /></td>
                    <td className="amount"><CountValue value={row.segment_rows} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        <div className="area-charts-grid two">
          <ChartPanel descriptor={descriptors.certifiedChart} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
          <ChartPanel descriptor={descriptors.stillChart} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
          <ChartPanel descriptor={descriptors.paidChart} result={result} hasScope={hasScope}
            reportTitle={titleFor('down-payment-summary', 'Down Payment Chains')} onNavigate={onNavigate} onRetry={onRetry} />
        </div>
      </section>
    </>
  );
}

// Suppliers ----------------------------------------------------------------------------------

const SUPPLIER_PO_SORT_OPTIONS = [
  { field: 'po_count', direction: 'desc', label: 'PO count: highest first' },
  { field: 'vendor_code', direction: 'asc', label: 'Supplier code: A–Z' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
];
const SUPPLIER_PO_SORT_TYPES = {
  po_count: 'integer', vendor_code: 'text', company_code: 'text', currency: 'text',
};
const SUPPLIER_PO_SORT_TIES = ['company_code', 'vendor_code', 'currency'];

const SUPPLIER_CLASS_SORT_OPTIONS = [
  { field: 'amount', direction: 'desc', label: 'Amount: highest first' },
  { field: 'amount', direction: 'asc', label: 'Amount: lowest first' },
  { field: 'bucket', direction: 'asc', label: 'Supplier class: A–Z' },
];

function SuppliersDashboard({ area, results, reports, hasScope, onNavigate, onRetry }) {
  const [poSort, setPoSort] = useState({ field: 'po_count', direction: 'desc' });
  const [classSort, setClassSort] = useState({ field: 'amount', direction: 'desc' });
  const resultFor = (call) => results[call];
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const spendResult = resultFor('supplier-spend');
  const poResult = resultFor('po-counts-vendors');
  const topReason = area.unavailable?.find((item) => item.title === 'Top three suppliers and concentration');
  const profileReason = area.unavailable?.find((item) => item.title === 'Supplier profile');
  const spendDescriptor = { label: 'Invoiced by supplier class', reportId: 'supplier-classes', call: 'supplier-spend', kind: 'supplierSpend', definitionId: 'supplier-classes', source: 'Source: published invoices by supplier class' };
  const classChart = { title: 'Spend by supplier class', reportId: 'supplier-classes', call: 'supplier-spend', kind: 'supplierClasses', definitionId: 'supplier-classes' };
  const poChart = { title: 'PO count by supplier', reportId: 'supplier-po-counts', reportTitle: 'Suppliers by PO count', call: 'po-counts-vendors', kind: 'entityCurrency', field: 'po_count', valueKind: 'count', definitionId: 'supplier-po-counts' };
  const poPayload = poResult?.status === 'ready' ? poResult.payload : null;
  const poRows = Array.isArray(poPayload?.rows) ? poPayload.rows : [];
  const { preferred } = useContext(CompanyCurrencyContext);
  const poCurrency = openingCurrency([...new Set(poRows.map((row) => row.currency).filter(Boolean))], preferred);
  const sortedPoRows = sortRecords(poRows, poSort, SUPPLIER_PO_SORT_TYPES, SUPPLIER_PO_SORT_TIES);
  const poControls = (
    <SortByControl idPrefix="suppliers-po-chart" label="Sort supplier PO chart by"
      options={SUPPLIER_PO_SORT_OPTIONS} value={poSort} onChange={setPoSort} />
  );
  const classControls = (
    <SortByControl idPrefix="suppliers-class-chart" label="Sort supplier classes by"
      options={SUPPLIER_CLASS_SORT_OPTIONS} value={classSort} onChange={setClassSort} />
  );
  return (
    <section className="area-suppliers" aria-label="Supplier activity">
      <div className="area-charts">
        <ChartPanel descriptor={poChart} result={poResult} hasScope={hasScope}
          reportTitle={titleFor('supplier-po-counts', 'Suppliers by PO count')} onNavigate={onNavigate} onRetry={onRetry}
          controls={poControls} chartOptions={{ rows: sortedPoRows, currency: poCurrency }} />
        <section className="area-panel fact" role="group" aria-label="Top three suppliers: Unavailable">
          <div className="area-panel-head">
            <h2>Top three suppliers</h2>
            <span className="area-badge warn">Unavailable</span>
          </div>
          <p className="area-panel-desc">{topReason?.reason ?? 'Ranked supplier-spend and supplier-concentration measures are not published.'}</p>
          <p className="area-panel-desc">{profileReason?.reason ?? 'A supplier profile needs an authorised stable supplier identity and a combined supplier service.'}</p>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('supplier-classes')}
            aria-label={`Open report — the ${titleFor('supplier-classes', 'Spend by supplier class')} report`}>
            Open report <AreaIcon name="right" />
          </button>
        </section>
      </div>
      <div className="area-charts-grid two">
        <ChartPanel descriptor={classChart} result={spendResult} hasScope={hasScope}
          reportTitle={titleFor('supplier-classes', 'Spend by supplier class')} onNavigate={onNavigate} onRetry={onRetry}
          controls={classControls} chartOptions={{ classSort }} />
        <HeadlinePanel descriptor={spendDescriptor} result={spendResult} hasScope={hasScope}
          reportTitle={titleFor('supplier-classes', 'Spend by supplier class')} onNavigate={onNavigate} onRetry={onRetry} />
      </div>
      <p className="area-chart-note">{SUPPLIER_CLASS_ORIGIN_NOTE}</p>
    </section>
  );
}

// Group finance ------------------------------------------------------------------------------

function FiscalColumns({ slots, widths, onNavigate, reportTitle }) {
  return (
    <div className="area-columns" role="group" aria-label="Fiscal period totals">
      {slots.map((slot, index) => (
        slot.gap ? (
          <span className="area-column-gap" key={slot.key}>{slot.gap}</span>
        ) : (
          <button type="button"
            className={`area-column${slot.negative ? ' negative' : ''}${slot.unknown ? ' area-column-unknown' : ''}`}
            key={slot.key}
            title={slot.exact || undefined}
            onClick={() => onNavigate('fiscal-trend')}
            aria-label={`${slot.label}: ${slot.accessible || slot.value}. Open the ${reportTitle} report.`}>
            <span className="area-column-plot" aria-hidden="true">
              {!slot.unknown && !slot.zero && <i style={{ height: `${Math.max(2, widths[index])}%` }} />}
            </span>
            <span className="area-column-label">{slot.label}</span>{' '}
            <span className="area-column-value">{slot.value}</span>
          </button>
        )
      ))}
    </div>
  );
}

function LiveAllocationPanel({ summaryResult, coverageResult, reportTitle, hasScope, onNavigate, onRetry }) {
  const origin = useDataOrigin('allocation');
  const totals = allocationSummaryRows(summaryResult);
  const coverage = allocationCoverageRows(coverageResult);
  const summaryState = panelState({ hasScope, result: summaryResult, count: totals.length });
  const coverageState = panelState({ hasScope, result: coverageResult, count: coverage.length });
  const summaryMeta = summaryResult?.status === 'ready' ? summaryResult.payload?.meta : null;
  const coverageMeta = coverageResult?.status === 'ready' ? coverageResult.payload?.meta : null;
  return (
    <section className="area-panel area-allocation" aria-label="Live Allocation">
      <div className="area-panel-head">
        <div>
          <h2>Live Allocation</h2>
          <p className="area-panel-sub">Planned amounts shared across purchase order account assignments exactly once. {originText(origin, 'Synthetic calculation, not reconciled to SAP', 'Not reconciled to SAP', 'Not reconciled to SAP, and some of the data is synthetic')}; saved account scope documents are not applied by the service. Totals stay separate by company, basis and currency; no cross-currency total is combined.</p>
        </div>
        <button type="button" className="area-link-btn" onClick={() => onNavigate('allocation')}
          aria-label={`Open report — the ${reportTitle} report`}>
          Open report <AreaIcon name="right" />
        </button>
      </div>
      <div className="area-allocation-block">
        <h3>Summary totals by company, basis and currency</h3>
        {summaryState === 'ready' ? (
          <>
            <div className="area-table-wrap" role="region" aria-label="Allocation summary totals" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Allocation summary totals by company, basis and currency as returned</caption>
                <thead>
                  <tr>
                    <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
                    <th scope="col">Source lines</th><th scope="col">Allocated shares</th>
                    <th scope="col">Unassigned lines</th><th scope="col">Source total</th>
                    <th scope="col">Allocated total</th>
                  </tr>
                </thead>
                <tbody>
                  {totals.map((row) => (
                    <tr key={`${row.company_code}|${row.basis}|${row.currency}`}>
                      <th scope="row">{valueText(row.company_code)}</th>
                      <td>{valueText(row.basis)}</td>
                      <td>{valueText(row.currency)}</td>
                      <td className="amount"><CountValue value={row.source_line_count} /></td>
                      <td className="amount"><CountValue value={row.allocated_share_count} /></td>
                      <td className="amount"><CountValue value={row.unassigned_line_count} /></td>
                      <td className="amount"><Money value={row.source_total} iso={row.currency} /></td>
                      <td className="amount"><Money value={row.allocated_total} iso={row.currency} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="area-footnote">{footnoteText(summaryMeta, 'Loaded', 'Source: published allocation')}</p>
          </>
        ) : (
          <StatePanel state={summaryState} label="Allocation summary totals" error={summaryResult?.error}
            meta={summaryResult?.payload?.meta} onRetry={onRetry} />
        )}
      </div>
      <div className="area-allocation-block">
        <h3>Coverage by company</h3>
        {coverageState === 'ready' ? (
          <>
            <div className="area-table-wrap" role="region" aria-label="Allocation coverage" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Allocation coverage by company with source line and account row counts</caption>
                <thead>
                  <tr>
                    <th scope="col">Company</th><th scope="col">Source lines</th><th scope="col">Account rows</th>
                  </tr>
                </thead>
                <tbody>
                  {coverage.map((row) => (
                    <tr key={row.company_code}>
                      <th scope="row">{valueText(row.company_code)}</th>
                      <td className="amount"><CountValue value={row.source_line_count} /></td>
                      <td className="amount"><CountValue value={row.account_row_count} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="area-footnote">{footnoteText(coverageMeta, 'Loaded', 'Source: published allocation coverage')}</p>
          </>
        ) : (
          <StatePanel state={coverageState} label="Allocation coverage" error={coverageResult?.error}
            meta={coverageResult?.payload?.meta} onRetry={onRetry} />
        )}
      </div>
      <HowCalculated descriptor={{ definitionId: 'allocation' }} />
    </section>
  );
}

// AUD-70: invoiced by calendar month, one company, basis and currency to a row, as the service sums it. A month
// without invoices has no row and is not drawn as zero. A row opens its own invoice lines: company, month, basis
// and currency.
const MONTHS_SHOWN = 12;

function MonthGroup({ rows, unknown, widths, open }) {
  const [all, setAll] = useState(false);
  const { company_code: company, basis, currency } = rows[0];
  const from = all ? 0 : Math.max(0, rows.length - MONTHS_SHOWN);
  return (
    <details className="area-month-group" open={open}>
      <summary>{company} · {basisLabel(basis)} basis · {currency} · {rows.length === 1 ? '1 month' : `${rows.length} months`}</summary>
      {from > 0 && (
        <button type="button" className="area-mini-btn" onClick={() => setAll(true)}>Show all {rows.length} months</button>
      )}
      <div className="area-chart-bars">
        {rows.slice(from).map((row, index) => (
          <a className="area-bar-row" key={row.month}
            href={invoicedDrillHash({ company, month: row.month, basis, currency })}>
            <span className="area-bar-label">{monthLabel(row.month)} · <CountValue value={row.lines} /> {Number(row.lines) === 1 ? 'line' : 'lines'}</span>
            <span className="area-bar-track" aria-hidden="true">
              <span className={`area-bar-fill${isNegativeAmount(row.total) ? ' negative' : ''}`} style={{ width: `${widths.get(row)[0]}%` }} />
            </span>
            <span className="area-bar-value"><Money value={row.total} iso={currency} /></span>
            <span className="area-sr">, {company}, {basisLabel(basis)} basis. Open these Invoiced rows.</span>
          </a>
        ))}
      </div>
      {unknown > 0 && (
        <p className="area-chart-note"><CountValue value={unknown} /> invoice {unknown === 1 ? 'line' : 'lines'} of unknown origin {unknown === 1 ? 'is' : 'are'} not in these totals. The opened rows include {unknown === 1 ? 'it' : 'them'}.</p>
      )}
    </details>
  );
}

function InvoicedByMonth({ result, hasScope, currency, onRetry }) {
  const data = result?.status === 'ready' ? result.payload?.data : null;
  const rows = (data?.months ?? []).filter((row) => row.currency === currency);
  const state = panelState({ hasScope, result, count: rows.length });
  const scaled = trackWidths(rows.map((row) => ({ value: row.total })));
  const widths = new Map(rows.map((row, index) => [row, [scaled[index]]]));
  // Company-currency groups come first, so the group that opens is one of them (AUD-69).
  const groups = [...new Set(rows.map((row) => `${row.basis}|${row.company_code}`))]
    .sort((left, right) => Number(right.startsWith('LOCAL|')) - Number(left.startsWith('LOCAL|')) || left.localeCompare(right))
    .map((key) => rows.filter((row) => `${row.basis}|${row.company_code}` === key));
  const unknownFor = ([first]) => (data?.notes ?? [])
    .filter((note) => note.company_code === first.company_code && note.basis === first.basis && note.currency === currency)
    .reduce((sum, note) => sum + Number(note.lines), 0);
  return (
    <section className="area-panel area-chart" aria-label="Invoiced by month">
      <div className="area-panel-head">
        <div>
          <h2>Invoiced by month</h2>
          <p className="area-panel-sub">Calendar month of the posting date, in the chosen currency. A month without invoices is not listed. Select a month to open its invoice lines.</p>
        </div>
      </div>
      {state === 'ready' ? (
        <>
          {groups.map((group, index) => (
            <MonthGroup key={`${group[0].basis}|${group[0].company_code}|${currency}`} rows={group}
              unknown={unknownFor(group)} widths={widths} open={index === 0} />
          ))}
          {data.not_published?.length > 0 && <p className="area-chart-note">Not published: {data.not_published.join(', ')}.</p>}
          <p className="area-footnote">{panelFootnote({ source: 'Source: published invoices by month' }, result.payload)}</p>
          <HowCalculated descriptor={{ how: 'Signed invoice amounts net of tax, with and without a purchase order, added by the server for each calendar month of the posting date. Currencies and bases are never added together.' }} />
        </>
      ) : state === 'empty' ? (
        <p className="area-state">— No monthly Invoiced totals were returned for {currency || 'this scope'}.</p>
      ) : (
        <StatePanel state={state} label="Invoiced by month" error={result?.error} meta={result?.payload?.meta} onRetry={onRetry} />
      )}
    </section>
  );
}

function GroupFinanceDashboard({ area, results, reports, hasScope, onNavigate, onRetry }) {
  const format = useAreaFormat();
  const resultFor = (call) => results[call];
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const invoiced = resultFor('invoiced-summary');
  const fiscal = resultFor('fiscal-periods');
  const [pick, setPick] = useState('');
  const summaryRows = invoiced?.status === 'ready' ? summaryRowsAll(invoiced.payload) : [];
  const fiscalRows = fiscal?.status === 'ready' ? fiscal.payload.rows : [];
  const currencies = [...new Set([
    ...summaryRows.map((row) => row.currency),
    ...fiscalRows.map((row) => row.currency),
  ].filter(Boolean))];
  const { preferred } = useContext(CompanyCurrencyContext);
  const chosenCurrency = pick && currencies.includes(pick) ? pick : openingCurrency(currencies, preferred);
  const currencyRows = summaryRows.filter((row) => row.currency === chosenCurrency);
  const basisOrder = [...new Set(currencyRows.map((row) => row.basis).filter(Boolean))];
  const invoicedState = panelState({ hasScope, result: invoiced, count: summaryRows.length });
  const fiscalState = panelState({ hasScope, result: fiscal, count: fiscalRows.length });
  const invoicedDescriptor = { definitionId: 'invoiced-by-company', source: 'Source: published invoices' };
  const fiscalDescriptor = { definitionId: 'fiscal-trend', source: 'Source: published fiscal periods' };

  const currencyDocument = { title: 'Invoiced by company · Document', reportId: 'invoiced-by-company', call: 'invoiced-summary', kind: 'summaryCurrency', basis: 'DOCUMENT', currency: chosenCurrency, definitionId: 'invoiced-by-company', source: 'Source: published invoices' };
  const currencyLocal = { title: 'Invoiced by company · Local', reportId: 'invoiced-by-company', call: 'invoiced-summary', kind: 'summaryCurrency', basis: 'LOCAL', currency: chosenCurrency, definitionId: 'invoiced-by-company', source: 'Source: published invoices' };

  const fiscalForCurrency = fiscalRows.filter((row) => row.currency === chosenCurrency);
  const fiscalCompany = companyBasisFirst(fiscalForCurrency)[0]?.company_code;
  const periods = useCompanyPeriods(fiscalRows, PAGE_TOP, fiscalCompany);
  const periodsForCurrency = periods.rows.filter((row) => row.currency === chosenCurrency && row.company_code === fiscalCompany);
  const firstFiscal = newestYearFirst(companyBasisFirst(periodsForCurrency))[0] ?? null;
  const sameFiscalGroup = (row) => firstFiscal && row.company_code === firstFiscal.company_code
    && row.basis === firstFiscal.basis && row.origin === firstFiscal.origin
    && row.fiscal_year === firstFiscal.fiscal_year && row.currency === firstFiscal.currency;
  const fiscalGroupRows = firstFiscal ? periodsForCurrency.filter(sameFiscalGroup) : [];
  const fiscalRegular = fiscalGroupRows.filter((row) => Number(row.fiscal_period) >= 1 && Number(row.fiscal_period) <= 12)
    .sort((left, right) => Number(left.fiscal_period) - Number(right.fiscal_period));
  const fiscalSpecial = fiscalGroupRows.filter((row) => Number(row.fiscal_period) >= 13)
    .sort((left, right) => Number(left.fiscal_period) - Number(right.fiscal_period));
  const fiscalSlots = [];
  if (fiscalRegular.length > 0) {
    const byPeriod = new Map(fiscalRegular.map((row) => [Number(row.fiscal_period), row]));
    const periodNumbers = [...byPeriod.keys()];
    const minPeriod = Math.min(...periodNumbers);
    const maxPeriod = Math.max(...periodNumbers);
    for (let period = minPeriod; period <= maxPeriod; period += 1) {
      const row = byPeriod.get(period);
      fiscalSlots.push(row ? {
        key: String(period),
        label: `${row.fiscal_year} / ${String(period).padStart(2, '0')}`,
        value: amountLabel(format, row.total, row.currency),
        accessible: format.amountAccessible(row.total, { iso: row.currency, mixed: true }),
        exact: format.amountExact(row.total, { iso: row.currency, mixed: true }),
        rawValue: valueText(row.total),
        currency: '',
        negative: isNegativeAmount(row.total),
        zero: isZeroAmount(row.total),
        unknown: !isExactAmount(row.total),
      } : {
        key: `gap-${period}`,
        gap: `Period ${String(period).padStart(2, '0')}: no published period (gap, not zero).`,
      });
    }
  }
  const fiscalWidths = barWidths(fiscalSlots.map((slot) => ({ value: slot.gap || slot.unknown ? '0' : slot.rawValue })));
  const fiscalHasNegative = fiscalSlots.some((slot) => slot.negative);
  const fiscalCurrencies = [...new Set(fiscalRows.map((row) => row.currency).filter(Boolean))];

  const monthly = area.unavailable?.find((item) => item.id === 'monthly-invoiced-average');

  return (
    <>
      <section className="area-panel" aria-label="Invoiced by currency">
        <div className="area-panel-head">
          <div>
            <h2>Invoiced by currency</h2>
            <p className="area-panel-sub">Select a currency to compare companies on the same scale. Amounts stay separate by company, basis and origin; no cross-currency total is shown here. Choose Group EUR in the currency switch for the server-converted total.</p>
          </div>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('invoiced-by-company')}
            aria-label={`Open report — the ${titleFor('invoiced-by-company', 'Invoiced by company')} report`}>
            Open report <AreaIcon name="right" />
          </button>
        </div>
        {currencies.length > 0 && (
          <div className="area-chips" role="group" aria-label="Currency">
            {currencies.map((currency) => (
              <button type="button" className="area-chip" key={currency} aria-pressed={currency === chosenCurrency}
                onClick={() => setPick(currency)}>
                {currency}
              </button>
            ))}
          </div>
        )}
        {invoicedState === 'ready' ? (
          currencyRows.length === 0 ? (
            <p className="area-state">— No Invoiced summary rows were returned for {chosenCurrency || 'this scope'}.</p>
          ) : (
            <>
              {basisOrder.map((basis) => (
                <div className="area-stat-group" key={basis}>
                  <p className="area-stat-group-title">{basisLabel(basis)} basis · {chosenCurrency}</p>
                  <ul className="area-stat-list">
                    {currencyRows.filter((row) => row.basis === basis).map((row) => (
                      <li className="area-stat-row" key={`${row.company_code}|${row.origin}|${row.basis}|${row.currency}`}>
                        <span className="area-stat-label">{joinLabel(row.company_code, row.origin ? originLabel(row.origin) : null, `${countLabel(format, row.lines)} lines`)}</span>
                        <span className="area-stat-value"><Money value={row.total} iso={row.currency} /></span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="area-footnote">{panelFootnote(invoicedDescriptor, invoiced.payload)}</p>
              <HowCalculated descriptor={invoicedDescriptor} />
            </>
          )
        ) : (
          <StatePanel state={invoicedState} label="Invoiced by currency" error={invoiced?.error} meta={invoiced?.payload?.meta} onRetry={onRetry} />
        )}
      </section>

      <InvoicedByMonth result={resultFor('invoiced-monthly')} hasScope={hasScope} currency={chosenCurrency} onRetry={onRetry} />

      <div className="area-charts-grid two">
        <ChartPanel descriptor={currencyDocument} result={invoiced} hasScope={hasScope}
          reportTitle={titleFor('invoiced-by-company', 'Invoiced by company')} onNavigate={onNavigate} onRetry={onRetry} />
        <ChartPanel descriptor={currencyLocal} result={invoiced} hasScope={hasScope}
          reportTitle={titleFor('invoiced-by-company', 'Invoiced by company')} onNavigate={onNavigate} onRetry={onRetry} />
      </div>

      <div className="area-charts">
        <section className="area-panel area-chart" aria-label="Fiscal Trend by fiscal period">
          <div className="area-panel-head">
            <div>
              <h2>Fiscal Trend by fiscal period</h2>
              <p className="area-panel-sub">Columns are fiscal periods (periods 1–12 follow the company fiscal calendar; special periods 13–16 stay separate without dates). They are not labelled as calendar months.</p>
            </div>
            <button type="button" className="area-link-btn" onClick={() => onNavigate('fiscal-trend')}
              aria-label={`Open report — the ${titleFor('fiscal-trend', 'Fiscal Trend')} report`}>
              Open report <AreaIcon name="right" />
            </button>
          </div>
          {fiscalState === 'ready' ? (
            periods.status !== 'complete' ? (
              <TrendNotDrawn status={periods.status} company={fiscalCompany} onNavigate={onNavigate} reportTitle={titleFor('fiscal-trend', 'Fiscal Trend')} />
            ) : !firstFiscal ? (
              <p className="area-state">— No Fiscal Trend rows were returned for {chosenCurrency || 'this scope'}.</p>
            ) : (
              <>
                <p className="area-chart-unit">{joinLabel(firstFiscal.company_code, basisLabel(firstFiscal.basis), firstFiscal.origin ? originLabel(firstFiscal.origin) : null, `amount in ${firstFiscal.currency}`)}{firstFiscal.fiscal_year ? ` · fiscal year ${firstFiscal.fiscal_year}` : ''}</p>
                {fiscalSlots.length > 0 ? (
                  <FiscalColumns slots={fiscalSlots} widths={fiscalWidths} onNavigate={onNavigate}
                    reportTitle={titleFor('fiscal-trend', 'Fiscal Trend')} />
                ) : (
                  <p className="area-state">No regular fiscal-period columns were returned for this group; special periods are listed below.</p>
                )}
                {fiscalHasNegative && <p className="area-chart-note">Negative period totals are marked amber with their signed exact value; column height is the amount magnitude and exact signed values are also in the table below.</p>}
                {fiscalSpecial.length > 0 && (
                  <div className="area-stat-group">
                    <p className="area-stat-group-title">Special periods (no calendar dates)</p>
                    <ul className="area-stat-list">
                      {fiscalSpecial.map((row) => (
                        <li className="area-stat-row" key={`${row.fiscal_year}|${row.fiscal_period}`}>
                          <span className="area-stat-label">{`${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')} (special period)`}</span>
                          <span className="area-stat-value"><Money value={row.total} iso={row.currency} /> · {countLabel(format, row.lines)} lines</span>
                        </li>
                      ))}
                    </ul>
                    <p className="area-chart-note">Special periods 13–16 have no calendar dates and are listed separately, never drawn as calendar months.</p>
                  </div>
                )}
                <div className="area-table-wrap" role="region" aria-label="Fiscal Trend exact periods" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                  <table className="area-table">
                    <caption className="area-sr">Exact fiscal-period totals for the selected currency group as returned</caption>
                    <thead>
                      <tr><th scope="col">Period</th><th scope="col" className="amount">Total</th><th scope="col">Currency</th><th scope="col" className="amount">Lines</th></tr>
                    </thead>
                    <tbody>
                      {[...fiscalRegular, ...fiscalSpecial].map((row) => (
                        <tr key={`${row.fiscal_year}|${row.fiscal_period}`}>
                          <th scope="row">{`${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`}{Number(row.fiscal_period) >= 13 ? ' (special)' : ''}</th>
                          <td className="amount"><Money value={row.total} iso={row.currency} /></td>
                          <td>{valueText(row.currency)}</td>
                          <td className="amount"><CountValue value={row.lines} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {[...fiscalForCurrency, ...periodsForCurrency].some((row) => !sameFiscalGroup(row)) && <p className="area-chart-note">Only one company, basis, origin and fiscal-year group for {chosenCurrency} is charted; other groups are in the Fiscal Trend report.</p>}
                <p className="area-footnote">{trendFootnote(fiscal.payload.meta, periods, 'Source: published fiscal periods')}</p>
                <HowCalculated descriptor={{ ...fiscalDescriptor, how: 'Fiscal Trend has its own data version and amount basis; its fiscal-period totals are never added to Invoiced by company figures.' }} />
              </>
            )
          ) : (
            <StatePanel state={fiscalState} label="Fiscal Trend" error={fiscal?.error} meta={fiscal?.payload?.meta} onRetry={onRetry} />
          )}
        </section>

        <div className="area-stack">
          <section className="area-panel fact" aria-label="Fiscal trends by currency">
            <div className="area-panel-head"><h2>Fiscal trends</h2></div>
            <p className="area-panel-desc">Open a full-year Fiscal Trend report for one currency.</p>
            {fiscalCurrencies.length > 0 ? (
              <ul className="area-stat-list">
                {fiscalCurrencies.map((currency) => (
                  <li className="area-stat-row" key={currency}>
                    <span className="area-stat-label"><strong>{currency}</strong> · Fiscal Trend</span>
                    <button type="button" className="area-link-btn" onClick={() => onNavigate('fiscal-trend')}
                      aria-label={`Open report for ${currency} — the ${titleFor('fiscal-trend', 'Fiscal Trend')} report`}>
                      Open report <AreaIcon name="right" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="area-state">Currencies appear here when Fiscal Trend returns rows.</p>
            )}
            {monthly && (
              <div className="area-state">
                <span className="area-badge warn">Unavailable</span> {monthly.reason}
              </div>
            )}
          </section>
        </div>
      </div>

      <LiveAllocationPanel
        summaryResult={resultFor('allocation-summary')}
        coverageResult={resultFor('allocation-coverage')}
        reportTitle={titleFor('allocation', 'Allocation')}
        hasScope={hasScope}
        onNavigate={onNavigate}
        onRetry={onRetry}
      />
    </>
  );
}

// --- page shell ----------------------------------------------------------------------------

const AREA_REPORTING_MEASURE = Object.freeze({
  procurement: 'PO counts',
  payables: 'Invoiced summary',
  projects: 'Down-payment-chain groups',
  suppliers: 'Supplier spend and PO counts',
  'group-finance': 'Invoiced summary and fiscal periods',
});

function ScopeBand({
  area, view, hasScope, results, groupEur = false, onGroupEurChange, refused = null, rateChanged = false,
}) {
  const parsed = parseCompanyCodes(view?.companies);
  const companies = view?.companies === 'all'
    ? 'All accessible companies'
    : parsed.codes.join(', ');
  const dates = view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates (coverage shown per panel)';
  const currencies = collectAreaCurrencies(results);
  const primaryCalls = (area.reads ?? []).map((read) => read.call);
  const reported = reportedCompanyCount(results, primaryCalls);
  const totalCompanies = parsed.all ? null : parsed.codes.length;
  const reporting = reported > 0
    ? (totalCompanies ? `${reported} of ${totalCompanies} ${totalCompanies === 1 ? 'company' : 'companies'}` : `${reported} ${reported === 1 ? 'company' : 'companies'}`)
    : 'No returned rows yet';
  const currencyText = groupEur
    ? (refused ? 'Group EUR · not shown for this selection' : 'Group EUR · server-converted totals and rows')
    : currencyCountLabel(currencies, { document: areaShowsDocumentCurrency(results) });
  return (
    <div className="area-scope-band" role="note" aria-label="Applied scope and date basis">
      <span><strong>Scope:</strong> {hasScope ? companies : 'None selected'}</span>
      <span><strong>Dashboard dates:</strong> {dates}</span>
      <span className="area-applied-meta">
        <strong>Currencies:</strong> {currencyText}
        {' · '}<strong>Reporting:</strong> {reporting} · {AREA_REPORTING_MEASURE[area.id] ?? 'area sources'}
      </span>
      <span className="area-scope-meta"><strong>Date basis:</strong> {area.dateBasis}</span>
      <AreaEurScope areaId={area.id} view={view} results={results} groupEur={groupEur}
        onGroupEurChange={onGroupEurChange} refused={refused} rateChanged={rateChanged} />
    </div>
  );
}

function NeedsYouPanel({ needsYou, onNavigate }) {
  if (needsYou === undefined || needsYou === null) return null;
  const count = typeof needsYou.count === 'number' ? needsYou.count : null;
  return (
    <section className="area-panel area-needs" aria-label="Needs you">
      <div className="area-panel-head">
        <div>
          <h2>Needs you</h2>
          <p className="area-panel-sub">Across all companies in scope — the whole-scope published check, not a per-area count.</p>
        </div>
        <button type="button" className="area-text-link" onClick={() => onNavigate('needs')}>
          Action centre <AreaIcon name="right" />
        </button>
      </div>
      {count > 0 ? (
        <p className="area-needs-line">
          <span className="area-needs-count">{count}</span>
          {' '}{needsYou.label ?? 'items need attention across all companies in scope'}
        </p>
      ) : count === 0 ? (
        <p className="area-needs-line">No items need you across all companies in scope.</p>
      ) : (
        <p className="area-needs-line">{needsYou.label ?? 'Needs attention across all companies in scope'}</p>
      )}
    </section>
  );
}

function ignoresDashboardDates(area) {
  return (area.reads ?? []).some((read) => DATE_IGNORING_CALLS.has(read.call));
}

export function AreaPage({
  areaId, view, reports = [], comingLater = [], onNavigate, needsYou,
  favouriteIds, onToggleFavourite, numberPreferences, companies = NO_ROWS,
  groupEur = false, onGroupEurChange,
}) {
  const area = areaById.get(areaId);
  const currencyContext = useMemo(
    () => ({ companies, preferred: scopeCurrency(companies, view?.companies) }),
    [companies, view?.companies]);
  const [results, setResults] = useState({});
  const [reload, setReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const [eurRateType, setEurRateType] = useState(null);
  const eurRateTypeRef = useRef(null);
  // AUD-57: the EUR probe is asked only for a scoped payables area once incomplete-origin is published.
  const originPublished = useIsPublished(
    areaId === 'payables' && view?.companies ? 'incomplete-origin' : null,
    reload,
  );
  const payablesProbeRequest = originEurProbeRequest(
    areaId === 'payables' ? view?.companies : null,
    originPublished,
  );
  const payablesProbe = useEurProbe(
    payablesProbeRequest.url,
    payablesProbeRequest.unpublished ? EUR_NOTHING_PUBLISHED : null,
  );
  const payablesProbeReloadRef = useRef(null);
  payablesProbeReloadRef.current = payablesProbe.onRateChanged;
  const probeKey = areaId === 'payables' && groupEur ? `${payablesProbe.loading}|${payablesProbe.rateType ?? ''}` : '';
  const hasScope = Boolean(view?.companies);
  const scopeKey = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}|${groupEur ? 'eur' : 'company'}`;
  const retry = () => { setRateChanged(false); forgetMeasures(); setReload((value) => value + 1); };
  const format = useMemo(() => createAreaFormat(numberPreferences), [numberPreferences]);
  // Area drill-downs open reports through the shell's page-id route so report
  // headings receive keyboard focus like report links in the library.
  const go = (id) => { if (id && onNavigate) onNavigate(id, { focusReportHeading: true }); };
  useEffect(() => { setRateChanged(false); }, [groupEur, areaId, view?.companies]);

  const changeGroupEur = (next) => {
    setRateChanged(false);
    onGroupEurChange?.(next);
  };

  useEffect(() => {
    if (!area || !view?.companies) { setResults({}); return undefined; }
    if (areaId === 'payables' && groupEur && payablesProbe.loading) { setResults({}); return undefined; }
    const controller = new AbortController();
    setResults({});
    const fetchers = groupEur ? { ...FETCHERS, ...EUR_FETCHERS } : FETCHERS;
    const expectedRateType = groupEur ? (eurRateTypeRef.current ?? payablesProbe.rateType) : null;
    let reloadingForRateType = false;
    for (const call of [...new Set((area.reads ?? []).map((read) => read.call))]) {
      const fetcher = fetchers[call];
      if (!fetcher) continue;
      fetcher(view, controller.signal, {
        eur: groupEur, expectedRateType,
      })
        .then((payload) => {
          if (controller.signal.aborted) return;
          if (groupEur && call === 'incomplete-origin' && payload?.meta?.eur) {
            eurRateTypeRef.current = payload.meta.rateType ?? null;
            setEurRateType(payload.meta.rateType ?? null);
          }
          setResults((now) => ({ ...now, [call]: { status: 'ready', payload } }));
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          // Another rate type by now: every EUR read is asked again so two types are never on one page.
          if (groupEur && error?.code === 'RateTypeChanged') {
            if (call === 'incomplete-origin') {
              eurRateTypeRef.current = null;
              payablesProbeReloadRef.current?.();
            }
            if (!reloadingForRateType) {
              reloadingForRateType = true;
              setRateChanged(true);
              setReload((value) => value + 1);
            }
            return;
          }
          setResults((now) => ({ ...now, [call]: { status: 'error', error } }));
        });
    }
    return () => controller.abort();
    // scopeKey stands in for the view object so a fresh-but-equal scope does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaId, scopeKey, reload, groupEur, probeKey]);

  const refused = groupEur
    ? Object.values(results).map((result) => result?.error).find((error) => eurRefused(error)) ?? null
    : null;

  if (!area) {
    return (
      <div className="area-page">
        <style>{styles}</style>
        <div className="page-head area-head">
          <div>
            <h1>Area not found</h1>
            <p className="area-sub">This area is not registered. Open a report from the navigation instead.</p>
          </div>
        </div>
      </div>
    );
  }

  const title = area.title ?? area.name;
  const dateNote = hasScope && ignoresDashboardDates(area);
  const partial = hasScope && areaPartialNotice(results);
  const dashboardProps = {
    area, results, hasScope, view, reports, onNavigate: go, onRetry: retry,
    groupEur, onGroupEurChange, eurRateType, eurRateChanged: rateChanged, numberPreferences, eurProbe: payablesProbe,
  };
  let dashboard = null;
  if (groupEur && ['procurement', 'payables', 'projects', 'suppliers', 'group-finance'].includes(area.id)) {
    dashboard = (
      <AreaEurDashboard area={area} results={results} view={view} reports={reports} hasScope={hasScope}
        onNavigate={go} onRetry={retry} numberPreferences={numberPreferences}
        groupEur={groupEur} onGroupEurChange={changeGroupEur} eurProbe={payablesProbe}
        eurRateType={eurRateType} eurRateChanged={rateChanged} />
    );
  } else if (area.id === 'procurement') dashboard = <ProcurementDashboard {...dashboardProps} />;
  else if (area.id === 'payables') dashboard = <PayablesDashboard {...dashboardProps} />;
  else if (area.id === 'projects') dashboard = <ProjectsDashboard {...dashboardProps} />;
  else if (area.id === 'suppliers') dashboard = <SuppliersDashboard {...dashboardProps} />;
  else if (area.id === 'group-finance') dashboard = <GroupFinanceDashboard {...dashboardProps} />;

  return (
    <div className="area-page">
      <style>{styles}</style>
      <AreaFormatContext.Provider value={format}>
        <CompanyCurrencyContext.Provider value={currencyContext}>
        <CompanyFirstSurface ariaLabel={title} className="area-cf">
          <div className="page-head area-head">
            <div>
              <h1>{title}</h1>
              <p className="area-question">{area.question}</p>
              <p className="area-sub">{area.blurb}</p>
            </div>
          </div>
          <ScopeBand area={area} view={view} hasScope={hasScope} results={results}
            groupEur={groupEur} onGroupEurChange={changeGroupEur} refused={refused} rateChanged={rateChanged} />
          {!hasScope && (
            <div role="status" className="area-scope-notice">
              <strong>Choose a scope to continue.</strong> Use the scope control at the top of the page, then return — figures are only loaded for a chosen scope.
            </div>
          )}
          {partial && (
            <div className="area-partial-warning" role="status">
              <strong>Partial data.</strong> Some selected companies or dates have partial coverage for this area.{' '}
              <button type="button" className="area-text-link" onClick={() => {
                const target = document.getElementById('area-coverage');
                if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
                if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
              }}>
                Review coverage
              </button>
            </div>
          )}
          {dateNote && (
            <p className="area-page-note">Dashboard dates are not applied to some panels on this page; those panels show their coverage or publication dates.</p>
          )}
          {hasScope && dashboard}
          {/* Keyed so dates read for one area or scope are never kept for another. */}
          <DataDates key={`${area.id}|${view?.companies ?? ''}`} measures={AREA_MEASURES[area.id]} companies={view?.companies} />
          <NeedsYouPanel needsYou={needsYou} onNavigate={go} />
          <ReportsPanel area={area} title={title} reports={reports} comingLater={comingLater} onNavigate={go}
            favouriteIds={favouriteIds} onToggleFavourite={onToggleFavourite} />
          <CoveragePanel area={area} title={title} results={results} hasScope={hasScope} />
        </CompanyFirstSurface>
        </CompanyCurrencyContext.Provider>
      </AreaFormatContext.Provider>
    </div>
  );
}

export default AreaPage;
