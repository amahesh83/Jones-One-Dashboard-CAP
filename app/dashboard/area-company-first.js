// Pure helpers for the Company First presentation of the five business-area
// dashboards (lane H / package 3B).
//
// No React, no DOM and no business values are stored here. Money enters as exact
// decimal strings from the service and is formatted through the shared
// number-format module; nothing is summed, converted, ranked across currencies
// or parsed through Number. Node tests import this file directly.
import { datedText } from './date-format.js';
import {
  NUMBER_FORMAT_DEFAULTS,
  formatNumber,
} from './number-format.js';
import { normalizeNumberPreferences } from './preferences.js';
import { summaryRowsForCompany } from './home-company-first.js';

// Fields the shared preference payload validates. Passing no preferences uses
// the approved NUMBER_FORMAT_DEFAULTS (grouped exact, 2 dp, ISO prefix,
// accounting negatives).
export const AREA_NUMBER_DEFAULTS = Object.freeze({
  grouping: NUMBER_FORMAT_DEFAULTS.grouping,
  decimalPlaces: NUMBER_FORMAT_DEFAULTS.decimalPlaces,
  display: NUMBER_FORMAT_DEFAULTS.display,
  currencyDisplay: NUMBER_FORMAT_DEFAULTS.currencyDisplay,
  negativeStyle: NUMBER_FORMAT_DEFAULTS.negativeStyle,
  percentDigits: NUMBER_FORMAT_DEFAULTS.percentDigits,
});

const isMissing = (value) => value === null || value === undefined
  || value === '—'
  || (typeof value === 'string' && value.trim() === '');

const isoOf = (meta) => (typeof meta?.iso === 'string' && meta.iso.trim()
  ? meta.iso.trim().toUpperCase() : undefined);

// One formatter per mounted area page. `numberPreferences` is optional and
// validated; arrays/strings/corrupt values fall back to the defaults.
export function createAreaFormat(numberPreferences) {
  const preferences = normalizeNumberPreferences(numberPreferences ?? AREA_NUMBER_DEFAULTS);
  const base = {
    grouping: preferences.grouping,
    decimalPlaces: preferences.decimalPlaces,
    display: preferences.display,
    currencyDisplay: preferences.currencyDisplay,
    negativeStyle: preferences.negativeStyle,
    percentDigits: preferences.percentDigits,
  };
  const missingResult = (value) => ({
    ok: false,
    status: isMissing(value) ? 'null' : 'invalid',
    text: '—',
    accessibleText: 'No value returned',
    fullText: '—',
    exactText: '—',
    reason: isMissing(value) ? 'No value was returned for this figure.' : 'The figure is not an exact decimal string.',
  });

  function amountResult(value, meta = {}) {
    if (isMissing(value)) return missingResult(value);
    // Monetary values are exact decimal strings; a JS number is refused rather
    // than converted through binary floating point.
    if (typeof value !== 'string') return missingResult(value);
    return formatNumber(value, {
      ...base,
      role: 'amount',
      iso: isoOf(meta),
      basis: meta.basis,
      company: meta.company,
      // Area pages keep company currencies separate; mixed-currency contexts
      // never hide the ISO code even when the preference requests a symbol.
      mixed: meta.mixed ?? true,
    });
  }

  function countResult(value) {
    if (isMissing(value)) return missingResult(value);
    let text = value;
    if (typeof value === 'number') {
      if (!Number.isInteger(value)) return missingResult(value);
      text = String(value);
    }
    if (typeof text !== 'string') return missingResult(value);
    return formatNumber(text, { ...base, role: 'count' });
  }

  const areaFormat = {
    preferences,
    amountResult,
    countResult,
    amountText(value, meta) {
      const result = amountResult(value, meta);
      return result.ok ? result.text : '—';
    },
    amountAccessible(value, meta) {
      const result = amountResult(value, meta);
      if (!result.ok) return 'No value returned';
      return result.accessibleText ?? result.text;
    },
    amountExact(value, meta) {
      const result = amountResult(value, meta);
      if (!result.ok) return '—';
      return result.fullText ?? result.text;
    },
    countText(value) {
      const result = countResult(value);
      if (result.ok) return result.text;
      return isMissing(value) ? '—' : String(value);
    },
    countExact(value) {
      const result = countResult(value);
      if (!result.ok) return isMissing(value) ? '—' : String(value);
      return result.fullText ?? result.text;
    },
    identifierText(value) {
      return isMissing(value) ? '—' : String(value);
    },
    // Injected callbacks for CompanyH hierarchy cells. kind 'count' renders an
    // integer; everything else is a money amount with its ISO kept visible.
    formatValue(value, meta = {}) {
      if (meta.kind === 'count') return areaFormat.countText(value);
      const result = amountResult(value, { iso: meta.iso, mixed: true });
      return result.ok ? result.text : '—';
    },
    formatExact(value, meta = {}) {
      if (meta.kind === 'count') return areaFormat.countExact(value);
      const result = amountResult(value, { iso: meta.iso, mixed: true });
      return result.ok ? (result.fullText ?? result.text) : '—';
    },
  };
  return areaFormat;
}

// --- applied-scope summaries -------------------------------------------------

export function parseCompanyCodes(companies) {
  if (companies === 'all') return { all: true, codes: [] };
  if (typeof companies !== 'string') return { all: false, codes: [] };
  const codes = [...new Set(companies.split(',').map((code) => code.trim()).filter(Boolean))];
  return { all: false, codes };
}

function pushCurrency(set, value) {
  if (typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim())) set.add(value.trim().toUpperCase());
}

function collectFromRows(set, rows) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (row && typeof row === 'object') pushCurrency(set, row.currency ?? row.iso);
  }
}

export function collectAreaCurrencies(results) {
  const currencies = new Set();
  for (const result of Object.values(results || {})) {
    if (!result || result.status !== 'ready') continue;
    const payload = result.payload || {};
    if (Array.isArray(payload.data?.totals)) collectFromRows(currencies, payload.data.totals);
    if (Array.isArray(payload.data?.groups)) collectFromRows(currencies, payload.data.groups);
    collectFromRows(currencies, payload.rows);
  }
  return [...currencies].sort();
}

// AUD-78: an area's tables hold document-currency rows as well, so the count says which it is. The filter bar
// counts company currencies only.
export function areaShowsDocumentCurrency(results) {
  return Object.values(results || {}).some((result) => {
    if (result?.status !== 'ready') return false;
    const payload = result.payload || {};
    return [payload.data?.totals, payload.data?.groups, payload.rows]
      .some((rows) => Array.isArray(rows) && rows.some((row) => row?.basis === 'DOCUMENT'));
  });
}

export function currencyCountLabel(currencies, { document = false } = {}) {
  const list = Array.isArray(currencies) ? currencies.filter(Boolean) : [];
  if (document && list.length > 1) return `${list.length} company and document currencies kept separate`;
  if (list.length > 1) return `Company currencies · ${list.length} currencies kept separate`;
  if (list.length === 1) return `Company currency · ${list[0]}`;
  return 'Company currency';
}

// True when any settled source reports partial coverage or unpublished scope
// companies. Drives the single concise warning with Review coverage.
export function areaPartialNotice(results) {
  for (const result of Object.values(results || {})) {
    if (!result || result.status !== 'ready') continue;
    const meta = result.payload?.meta ?? {};
    const notPublished = Array.isArray(meta.notPublished) ? meta.notPublished : [];
    if (meta.readiness === 'partial' || notPublished.length > 0) return true;
  }
  return false;
}

// Distinct company codes returned by the primary area reads, used for an honest
// reporting count without adding a service call.
export function reportedCompanyCount(results, calls) {
  const codes = new Set();
  for (const call of Array.isArray(calls) ? calls : []) {
    const result = results?.[call];
    if (!result || result.status !== 'ready') continue;
    const payload = result.payload || {};
    const rows = Array.isArray(payload.rows) ? payload.rows
      : Array.isArray(payload.data?.totals) ? payload.data.totals
        : Array.isArray(payload.data?.groups) ? payload.data.groups : [];
    for (const row of rows) {
      if (typeof row?.company_code === 'string' && row.company_code) codes.add(row.company_code);
    }
  }
  return codes.size;
}

// --- Company First states for service reads ---------------------------------

export function stateForReadResult(result) {
  if (!result) return 'loading';
  if (result.status === 'ready') return 'ready';
  const error = result.error || {};
  if (error.code === 'SourceNotPublished' || error.status === 424) return 'unpublished';
  if (error.status === 404) return 'unsupported';
  if (error.code === 'VersionChanged' || error.status === 409) return 'error';
  return 'error';
}

function cellReason(state, label) {
  if (state === 'unpublished') return `${label} is not published for this company selection.`;
  if (state === 'unsupported') return `${label} is not available for this selection.`;
  if (state === 'truncated') return `${label} is incomplete for this selection.`;
  return `${label} could not be loaded for this selection.`;
}

function coverageText(value, field) {
  return typeof value === 'string' && value ? value : field;
}

function summaryCell(result, companyCode, iso, label) {
  const state = stateForReadResult(result);
  if (state !== 'ready') {
    return { state, kind: 'money', iso: iso || undefined, reason: cellReason(state, label) };
  }
  const payload = result.payload || {};
  const totals = Array.isArray(payload.data?.totals) ? payload.data.totals : [];
  let rows = totals.filter((row) => String(row.company_code) === companyCode);
  if (!rows.length) {
    const notPublished = Array.isArray(payload.data?.not_published) ? payload.data.not_published
      : Array.isArray(payload.meta?.notPublished) ? payload.meta.notPublished : [];
    if (notPublished.includes(companyCode)) {
      return { state: 'unpublished', kind: 'money', iso: iso || undefined, reason: `${companyCode} is not published for ${label}.` };
    }
    return {
      state: 'empty', kind: 'money', iso: iso || undefined,
      reason: `No ${label} row was returned for ${companyCode}. Absence is not zero.`,
    };
  }
  // AUD-64: the same choice as Home. Company-currency (Local) rows first, so a
  // company that orders in several currencies still has one figure here.
  const selected = summaryRowsForCompany(payload.data, { code: companyCode, currency: iso });
  if (selected.rows.length) rows = selected.rows;
  if (selected.ambiguous || rows.length > 1) {
    return {
      state: 'unsupported', kind: 'money', iso: iso || undefined,
      reason: `${rows.length} ${label} rows were returned for ${companyCode}; no single value is chosen or summed here. Open the report.`,
    };
  }
  const row = rows[0];
  if (isMissing(row.total)) {
    return {
      state: 'empty', kind: 'money', iso: row.currency || iso || undefined,
      reason: `No ${label} total was returned for ${companyCode}.`,
    };
  }
  const meta = payload.meta ?? {};
  const coverage = meta.coveredFrom && meta.coveredTo ? `${datedText(meta.coveredFrom)} to ${datedText(meta.coveredTo)}` : undefined;
  return {
    state: 'ready',
    value: String(row.total),
    kind: 'money',
    iso: row.currency || iso || undefined,
    basis: row.basis ?? null,
    source: {
      id: `${label.toLowerCase().replaceAll(' ', '-')}/summary`,
      version: payload.data?.version ?? meta.version ?? null,
      coverage,
      asOf: meta.asOf ?? undefined,
    },
  };
}

function poCountsFor(poResult, companyCode) {
  if (!poResult || poResult.status !== 'ready') {
    const state = stateForReadResult(poResult);
    return {
      state,
      rows: [],
      cell: { state, kind: 'count', reason: cellReason(state, 'PO counts') },
      coverage: { state, label: state === 'unpublished' ? 'Not published' : state === 'loading' ? 'Loading' : 'Unavailable' },
    };
  }
  const rows = Array.isArray(poResult.payload?.rows) ? poResult.payload.rows : [];
  const matching = rows.filter((row) => String(row.company_code) === companyCode);
  if (!matching.length) {
    return {
      state: 'unpublished',
      rows: [],
      cell: {
        state: 'unpublished', kind: 'count',
        reason: `No PO counts row was returned for ${companyCode}. Absence is not zero.`,
      },
      coverage: { state: 'unpublished', label: 'Not published' },
    };
  }
  const distinct = new Set(matching.map((row) => `${row.po_headers}|${row.currency ?? ''}`));
  if (distinct.size > 1) {
    return {
      state: 'unsupported',
      rows: matching,
      cell: {
        state: 'unsupported', kind: 'count',
        reason: `${matching.length} PO count rows were returned for ${companyCode}; no single count is chosen or summed here. Open the report.`,
      },
      coverage: { state: 'unsupported', label: 'Not stated' },
    };
  }
  const row = matching[0];
  if (isMissing(row.po_headers)) {
    return {
      state: 'empty',
      rows: matching,
      cell: {
        state: 'empty', kind: 'count', iso: row.currency || undefined,
        reason: `No PO count was returned for ${companyCode}.`,
      },
      coverage: row.date_from && row.date_to
        ? { state: 'ready', label: `Reported · ${row.date_from} to ${row.date_to}`, tone: 'good' }
        : { state: 'ready', label: 'Reported', tone: 'good' },
    };
  }
  const dateFrom = coverageText(row.date_from, null);
  const dateTo = coverageText(row.date_to, null);
  return {
    state: 'ready',
    rows: matching,
    row,
    cell: {
      state: 'ready',
      value: String(row.po_headers),
      kind: 'count',
      iso: row.currency || undefined,
      source: {
        id: 'po-counts/Companies',
        version: row.version ?? null,
        coverage: dateFrom && dateTo ? `${dateFrom} to ${dateTo}` : undefined,
        asOf: row.loaded_at ?? undefined,
      },
    },
    coverage: dateFrom && dateTo
      ? { state: 'ready', label: `Reported · ${dateFrom} to ${dateTo}`, tone: 'good' }
      : { state: 'ready', label: 'Reported', tone: 'good' },
  };
}

// Build Company Hierarchy rows for the Procurement reference screen. Reads are
// the same area results already fetched; no new service call and no browser sum.
export function procurementCompanyRows({
  poCounts, committed, openCommitment, selectedCompanies = [],
} = {}) {
  const poRows = poCounts?.status === 'ready' && Array.isArray(poCounts.payload?.rows) ? poCounts.payload.rows : [];
  const summaryCodes = (result) => {
    if (!result || result.status !== 'ready') return [];
    const totals = Array.isArray(result.payload?.data?.totals) ? result.payload.data.totals : [];
    return totals.map((row) => row.company_code).filter(Boolean).map(String);
  };
  const codes = [...new Set([
    ...selectedCompanies.map(String),
    ...poRows.map((row) => row.company_code).filter(Boolean).map(String),
    ...summaryCodes(committed),
    ...summaryCodes(openCommitment),
  ])].sort();
  const bothBases = (result) => result?.status === 'ready'
    && Array.isArray(result.payload?.data?.totals)
    && result.payload.data.totals.some((row) => row.basis === 'DOCUMENT')
    && result.payload.data.totals.some((row) => row.basis === 'LOCAL');
  const committedBasisOmitted = bothBases(committed);
  const openBasisOmitted = bothBases(openCommitment);

  return codes.map((code) => {
    const po = poCountsFor(poCounts, code);
    const iso = po.row?.currency
      || summaryCell(committed, code, '', 'Committed').iso
      || summaryCell(openCommitment, code, '', 'Open commitment').iso
      || '';
    const committedCell = summaryCell(committed, code, iso, 'Committed');
    const openCell = summaryCell(openCommitment, code, iso, 'Open commitment');
    const effectivePeriods = [];
    if (po.row?.date_from && po.row?.date_to) {
      effectivePeriods.push(`PO counts coverage ${po.row.date_from} to ${po.row.date_to}${po.row.loaded_at ? ` (loaded ${po.row.loaded_at})` : ''}`);
    }
    if (committedCell.source?.coverage) effectivePeriods.push(`Committed coverage ${committedCell.source.coverage}`);
    if (openCell.source?.asOf) effectivePeriods.push(`Open commitment snapshot loaded ${openCell.source.asOf}`);
    const breakdown = [];
    if (po.row && !isMissing(po.row.po_lines)) {
      breakdown.push({ key: 'poLines', label: 'PO lines', value: String(po.row.po_lines), kind: 'count' });
    }
    if (committedCell.state === 'ready') {
      breakdown.push({
        key: 'committed', label: `Committed${committedCell.basis ? ` · ${committedCell.basis === 'DOCUMENT' ? 'Document' : 'Local'}` : ''} basis`,
        value: committedCell.value, iso: committedCell.iso, kind: 'money',
      });
    }
    if (openCell.state === 'ready') {
      breakdown.push({
        key: 'open', label: `Open commitment${openCell.basis ? ` · ${openCell.basis === 'DOCUMENT' ? 'Document' : 'Local'}` : ''} basis`,
        value: openCell.value, iso: openCell.iso, kind: 'money',
      });
    }
    const versionParts = [
      po.row?.version !== undefined && po.row?.version !== null ? `PO counts v${po.row.version}` : null,
      committed?.status === 'ready' && committed.payload?.meta?.version != null ? `Committed v${committed.payload.meta.version}` : null,
      openCommitment?.status === 'ready' && openCommitment.payload?.meta?.version != null ? `Open commitment v${openCommitment.payload.meta.version}` : null,
    ].filter(Boolean);
    const notes = [];
    if (committedBasisOmitted) notes.push('Committed is shown in company currency (Local basis); amounts by document currency are in the report.');
    if (openBasisOmitted) notes.push('Open commitment is shown in company currency (Local basis); amounts by document currency are in the report.');
    return {
      code,
      iso,
      cells: {
        poCount: po.cell,
        committed: committedCell,
        openCommitment: openCell,
        coverage: po.coverage,
      },
      coverage: po.coverage,
      flags: { poCountsUnpublished: po.state === 'unpublished' },
      detail: {
        effectivePeriods,
        status: versionParts.length ? `Source versions: ${versionParts.join(' · ')}` : '',
        breakdown,
        note: notes.join(' '),
        limitation: 'Each measure keeps its own service version and coverage dates. PO counts use their publication coverage dates and are not filtered by the dashboard dates; no monthly PO history is published.',
      },
      drill: { reportId: 'po-counts' },
    };
  });
}

export function procurementTableState({
  hasScope, poCounts, committed, openCommitment, rows = [],
} = {}) {
  if (!hasScope) return 'empty';
  const states = [stateForReadResult(poCounts), stateForReadResult(committed), stateForReadResult(openCommitment)];
  if (states.every((state) => state === 'loading')) return 'loading';
  if (rows.length > 0) return 'ready';
  if (states.every((state) => state === 'unpublished')) return 'unpublished';
  if (states.some((state) => state === 'error')) return 'error';
  if (states.some((state) => state === 'unpublished')) return 'unpublished';
  if (states.every((state) => state === 'unsupported')) return 'unsupported';
  return 'empty';
}

// --- Allocation summary/coverage helpers -----------------------------------

export function allocationSummaryRows(result) {
  if (!result || result.status !== 'ready') return [];
  return Array.isArray(result.payload?.data?.totals) ? result.payload.data.totals : [];
}

export function allocationCoverageRows(result) {
  if (!result || result.status !== 'ready') return [];
  return Array.isArray(result.payload?.rows) ? result.payload.rows : [];
}

export function allocationPanelState(summaryResult, coverageResult) {
  const summaryState = stateForReadResult(summaryResult);
  const coverageState = stateForReadResult(coverageResult);
  if (summaryState === 'loading' || coverageState === 'loading') return 'loading';
  if (summaryState === 'error' || coverageState === 'error') return 'error';
  if (summaryState === 'unpublished' && coverageState === 'unpublished') return 'unpublished';
  if (summaryState === 'unpublished' || coverageState === 'unpublished') return 'unpublished';
  if (summaryState === 'unsupported' && coverageState === 'unsupported') return 'unsupported';
  if (summaryState === 'unsupported' || coverageState === 'unsupported') return 'unsupported';
  const totals = allocationSummaryRows(summaryResult);
  const coverage = allocationCoverageRows(coverageResult);
  if (totals.length === 0 && coverage.length === 0) return 'empty';
  return 'ready';
}
