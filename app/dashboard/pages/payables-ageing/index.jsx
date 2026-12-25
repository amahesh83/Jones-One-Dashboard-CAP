import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { RowPartPager, useRowPart } from '../../row-parts.jsx';
import { resolveReportValue } from '../../report-values.js';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure, unpublishedEvidence,
} from '../../service-state.js';
import { useEffect, useRef, useState } from 'react';
import { json } from '../../api.js';
import { MIGRATED, MIGRATED_NOTE, bucketLabel } from '../../age-bucket.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, serverOrderBy, sortRows, sortValue } from '../../custom-sort.js';
import styles from './styles.js';
import {
  AGEING_CONTRACT_FACTS,
  AGEING_EXPORTS_REASON,
  ageBasisText,
  ageingFailureInfo,
  asOfText,
  countProps,
  groupAmountProps,
  valueText,
} from './view.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import PayablesAgeingEur, { eurTotalsUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { datedText, searchable } from '../../date-format.js';

// Payables Ageing inside ReportFrame: published aggregate coverage on Overview, the exact
// age-bucket groups on Rows, and an honest unsupported state on Exports (the service has no
// export function). Coverage and Groups are read pinned to one publication version with
// 200-row paging. Company, basis and currency filter both Coverage and Groups on the server;
// an age bucket filters Groups only because Coverage has no bucket field. A chart bar applies
// the bar's complete supported company/basis/currency/bucket slice, resets paging, and is
// shown as removable chips. No figure is summed, converted or combined in the browser;
// total_text and line_count are shown exactly as returned, and age_basis/as_of are shown
// verbatim with no default or inference. The measure is a synthetic aggregate publication,
// not SAP-certified.
const SERVICE = 'odata/v4/payables-ageing/';
const PAYABLES_AGEING_NOTES = notesFor('payables-ageing');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COVERAGE_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows', 'cleared_rows', 'eligible_rows', 'zero_open_rows'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'];
const COVERAGE_ORDER = ['company_code', 'basis', 'currency'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'bucket'];
const COVERAGE_SORT_OPTIONS = [
  { field: 'source_rows', direction: 'desc', label: 'Source rows: highest first' },
  { field: 'source_rows', direction: 'asc', label: 'Source rows: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'basis', direction: 'asc', label: 'Basis: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
];
const COVERAGE_DEFAULT_SORT = { field: 'source_rows', direction: 'desc' };
const COVERAGE_SORT_FIELDS = ['source_rows', 'company_code', 'basis', 'currency'];
const COVERAGE_FIELD_TYPES = {
  source_rows: 'numeric', open_rows: 'numeric', cleared_rows: 'numeric', eligible_rows: 'numeric', zero_open_rows: 'numeric',
  company_code: 'text', basis: 'text', currency: 'text', as_of: 'date',
};
const COVERAGE_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'basis', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
];
const GROUP_SORT_OPTIONS = [
  { field: 'total_text', direction: 'desc', label: 'Total: highest first' },
  { field: 'total_text', direction: 'asc', label: 'Total: lowest first' },
  { field: 'line_count', direction: 'desc', label: 'Lines: highest first' },
  { field: 'line_count', direction: 'asc', label: 'Lines: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'basis', direction: 'asc', label: 'Basis: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
  { field: 'bucket', direction: 'asc', label: 'Bucket: A–Z' },
];
const GROUP_DEFAULT_SORT = { field: 'total_text', direction: 'desc' };
const GROUP_SORT_FIELDS = ['total_text', 'line_count', 'company_code', 'basis', 'currency', 'bucket'];
// The server compares total_text as text, not as an exact decimal, so the
// Groups request keeps a stable page order and the loaded rows are sorted
// exactly in the browser (with an honest note while more rows remain).
const GROUP_SERVER_FIELDS = ['line_count', 'company_code', 'basis', 'currency', 'bucket'];
const GROUP_FIELD_TYPES = {
  total_text: 'amount', line_count: 'numeric',
  company_code: 'text', basis: 'text', currency: 'text', bucket: 'text', as_of: 'date',
};
const GROUP_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'basis', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
  { field: 'bucket', direction: 'asc' },
];
const EMPTY_FILTERS = Object.freeze({});
const FILTER_LABELS = Object.freeze({ company_code: 'Company', basis: 'Basis', currency: 'Currency', bucket: 'Age bucket' });
const SLICE_KEYS = ['company_code', 'basis', 'currency', 'bucket'];
const COMPANY_PATTERN = /^[A-Za-z0-9]{1,4}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const BUCKET_PATTERN = /^[A-Za-z0-9+._-]{1,32}$/;

function readPinned(id) {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
    return Array.isArray(raw) && raw.includes(id);
  } catch {
    return false;
  }
}

function usePinned(id) {
  const [pinned, setPinned] = useState(() => readPinned(id));
  function toggle() {
    setPinned((current) => {
      const next = !current;
      try {
        const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
        const list = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : [];
        const updated = next ? [...new Set([id, ...list])] : list.filter((item) => item !== id);
        localStorage.setItem(PINS_KEY, JSON.stringify(updated));
      } catch {
        // Pinning is a harmless display preference only.
      }
      return next;
    });
  }
  return [pinned, toggle];
}

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary')?.click();
}

function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

function useAccessibleTotal(companies) {
  const [total, setTotal] = useState(() => {
    if (!companies) return null;
    if (companies !== 'all') return new Set(String(companies).split(',').filter(Boolean)).size;
    return null;
  });
  useEffect(() => {
    if (!companies) { setTotal(null); return undefined; }
    if (companies !== 'all') {
      setTotal(new Set(String(companies).split(',').filter(Boolean)).size);
      return undefined;
    }
    let alive = true;
    readMyCompanies().then((result) => {
      if (alive && Array.isArray(result?.value)) setTotal(result.value.length);
    }).catch(() => { if (alive) setTotal(null); });
    return () => { alive = false; };
  }, [companies]);
  return total;
}

function basisLabel(basis) {
  if (basis === 'DOCUMENT') return 'Document';
  if (basis === 'LOCAL') return 'Local';
  return valueText(basis);
}

function filterText(filters, entity) {
  const clean = sanitizeAgeingFilters(filters);
  const parts = [];
  if (clean.company_code) parts.push(`company_code eq '${clean.company_code.replaceAll("'", "''")}'`);
  if (clean.basis) parts.push(`basis eq '${clean.basis}'`);
  if (clean.currency) parts.push(`currency eq '${clean.currency}'`);
  if (entity === 'Groups' && clean.bucket) {
    parts.push(`bucket eq '${clean.bucket.replaceAll("'", "''")}'`);
  }
  return parts.join(' and ');
}

function listUrl(entity, companies, skip, version, filters = EMPTY_FILTERS, sort = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  let order;
  if (entity === 'Coverage') {
    order = serverOrderBy(sort, COVERAGE_SORT_FIELDS, ['company_code', 'basis', 'currency']) || COVERAGE_ORDER.join(',');
  } else if (sort?.field === 'total_text') {
    order = GROUP_ORDER.join(',');
  } else {
    order = serverOrderBy(sort, GROUP_SERVER_FIELDS, ['company_code', 'basis', 'currency', 'bucket']) || GROUP_ORDER.join(',');
  }
  const filter = filterText(filters, entity);
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${encodeURIComponent(order)}&$top=${PAGE_SIZE}&$skip=${skip}`
    + (filter ? `&$filter=${encodeURIComponent(filter)}` : '');
}

async function readPage(entity, companies, skip, version, signal, filters = EMPTY_FILTERS, sort = null) {
  const response = await fetch(listUrl(entity, companies, skip, version, filters, sort), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error(`The service returned an invalid ${entity} response.`);
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
    throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readSnapshot(companies, signal, filters = EMPTY_FILTERS, pinnedVersion = null, sorts = {}) {
  let coverage;
  let groups;
  let version = pinnedVersion;
  if (version !== null && version !== undefined) {
    coverage = await readPage('Coverage', companies, 0, version, signal, filters, sorts.Coverage);
    groups = await readPage('Groups', companies, 0, version, signal, filters, sorts.Groups);
  } else {
    coverage = await readPage('Coverage', companies, 0, null, signal, filters, sorts.Coverage);
    version = coverage.version;
    if (version !== null) {
      groups = await readPage('Groups', companies, 0, version, signal, filters, sorts.Groups);
    } else {
      groups = await readPage('Groups', companies, 0, null, signal, filters, sorts.Groups);
      version = groups.version;
      if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, filters, sorts.Coverage);
    }
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return isVersionChangedFailure(failure);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function sanitizeAgeingFilters(filters) {
  const clean = {};
  if (typeof filters?.company_code === 'string' && COMPANY_PATTERN.test(filters.company_code)) clean.company_code = filters.company_code;
  if (filters?.basis === 'DOCUMENT' || filters?.basis === 'LOCAL') clean.basis = filters.basis;
  if (typeof filters?.currency === 'string' && CURRENCY_PATTERN.test(filters.currency)) clean.currency = filters.currency;
  if (typeof filters?.bucket === 'string' && BUCKET_PATTERN.test(filters.bucket)) clean.bucket = filters.bucket;
  return clean;
}

function displayFilterValue(key, value) {
  if (key === 'bucket') return bucketLabel(String(value));
  return key === 'basis' ? basisLabel(value) : String(value);
}

function describeSlice(filters) {
  const clean = sanitizeAgeingFilters(filters);
  const parts = SLICE_KEYS.filter((key) => clean[key] !== undefined)
    .map((key) => `${FILTER_LABELS[key]}: ${displayFilterValue(key, clean[key])}`);
  return parts.length ? parts.join(' · ') : 'none';
}

function coverageSliceSentence(filters) {
  const clean = sanitizeAgeingFilters(filters);
  if (!Object.keys(clean).length) return 'No report slice filter is applied.';
  const parts = [];
  if (clean.company_code) parts.push(`company ${clean.company_code}`);
  if (clean.basis) parts.push(`basis ${basisLabel(clean.basis)}`);
  if (clean.currency) parts.push(`currency ${clean.currency}`);
  const bucket = clean.bucket
    ? `; age bucket ${bucketLabel(clean.bucket)} applies to Groups only because Coverage has no age-bucket field`
    : '';
  return `Applied slice: ${parts.join(' · ')}${bucket}. Coverage rows are filtered on the server by company, basis and currency.`;
}

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(value, max) {
  if (max <= 0n) return 0;
  const magnitude = value < 0n ? -value : value;
  return Number((magnitude * 5000n) / max) / 100;
}

function CountValue({ value, label, company, asOf }) {
  const preferences = useReportNumberPreferences();
  return <ReportNumber {...countProps(value, { label, company, asOf })} preferences={preferences} />;
}

function GroupAmount({ row }) {
  const preferences = useReportNumberPreferences();
  return <ReportNumber {...groupAmountProps(row)} preferences={preferences} />;
}

function CoverageTable({ rows, emptyMessage }) {
  if (!rows.length) {
    return <ReportStatePanel state="empty" title="No matching data" reason={emptyMessage ?? 'No coverage rows were returned for this company scope. Empty rows do not establish a zero open position or a published age basis.'} />;
  }
  return <>
    <div className="payables-ageing-table-wrap" role="region" aria-label="Payables Ageing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="payables-ageing-table">
        <caption className="visually-hidden">Payables Ageing coverage by company, basis and currency with published age basis, as-of date and row counts</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Age basis</th><th scope="col">As of</th><th scope="col">Source rows</th>
          <th scope="col">Open rows</th><th scope="col">Cleared rows</th><th scope="col">Eligible rows</th>
          <th scope="col">Zero open rows</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.basis)}</td>
          <td>{valueText(row.currency)}</td><td>{ageBasisText(row.age_basis)}</td>
          <td>{asOfText(row.as_of)}</td>
          <td className="amount"><CountValue value={row.source_rows} label="Source rows" company={row.company_code} asOf={row.as_of} /></td>
          <td className="amount"><CountValue value={row.open_rows} label="Open rows" company={row.company_code} asOf={row.as_of} /></td>
          <td className="amount"><CountValue value={row.cleared_rows} label="Cleared rows" company={row.company_code} asOf={row.as_of} /></td>
          <td className="amount"><CountValue value={row.eligible_rows} label="Eligible rows" company={row.company_code} asOf={row.as_of} /></td>
          <td className="amount"><CountValue value={row.zero_open_rows} label="Zero open rows" company={row.company_code} asOf={row.as_of} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows, emptyMessage }) {
  if (!rows.length) {
    return <ReportStatePanel state="empty" title="No matching data" reason={emptyMessage ?? 'No age-bucket groups were returned for this company scope. Empty rows do not establish a zero open amount or line count.'} />;
  }
  return <>
    <div className="payables-ageing-table-wrap" role="region" aria-label="Payables Ageing groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="payables-ageing-table">
        <caption className="visually-hidden">Exact published open invoice age buckets and line counts by company, basis, currency and bucket</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Bucket</th><th scope="col">Age basis</th><th scope="col">As of</th>
          <th scope="col">Total</th><th scope="col">Lines</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.bucket}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.basis)}</td>
          <td>{valueText(row.currency)}</td>
          <td>{valueText(bucketLabel(row.bucket))}{row.bucket === MIGRATED && <><br /><small>{MIGRATED_NOTE}</small></>}</td>
          <td>{ageBasisText(row.age_basis)}</td><td>{asOfText(row.as_of)}</td>
          <td className="amount"><GroupAmount row={row} /></td>
          <td className="amount"><CountValue value={row.line_count} label="Lines" company={row.company_code} asOf={row.as_of} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function groupSeries(groups) {
  const series = [];
  const byKey = new Map();
  for (const row of groups) {
    const key = `${row.company_code ?? ''}|${row.basis ?? ''}|${row.currency ?? ''}`;
    let item = byKey.get(key);
    if (!item) {
      item = {
        key,
        company_code: row.company_code,
        basis: row.basis,
        currency: row.currency,
        age_basis: row.age_basis,
        as_of: row.as_of,
        rows: [],
      };
      byKey.set(key, item);
      series.push(item);
    }
    item.rows.push(row);
  }
  return series;
}

function exactBarSlice(row) {
  const candidate = {
    company_code: row.company_code,
    basis: row.basis,
    currency: row.currency,
    bucket: row.bucket,
  };
  if (SLICE_KEYS.some((key) => typeof candidate[key] !== 'string')) return null;
  const clean = sanitizeAgeingFilters(candidate);
  return SLICE_KEYS.every((key) => clean[key] === candidate[key]) ? clean : null;
}

function sameSlice(filters, slice) {
  const clean = sanitizeAgeingFilters(filters);
  return Boolean(slice) && SLICE_KEYS.every((key) => clean[key] === slice[key]);
}

// AUD-67: one block per company, basis and currency; a long selection is drawn in parts.
const CHART_SERIES = 10;

function AgeingChart({ groups, filters, onSlice }) {
  const preferences = useReportNumberPreferences();
  const [drawn, setDrawn] = useState(CHART_SERIES);
  if (!groups.length) {
    return (
      <section className="report-chart panel" aria-label="Open amount by age bucket chart">
        <div className="report-chart-head"><div><h2>Open amount by age bucket</h2>
          <p className="muted">No published age-bucket groups in this selection.</p></div></div>
        <ReportStatePanel state="empty" title="No matching data" reason="Empty rows do not establish a zero open amount." />
      </section>
    );
  }
  const series = groupSeries(groups);
  return (
    <section className="report-chart panel" aria-label="Open amount by age bucket chart">
      <div className="report-chart-head">
        <div>
          <h2>Open amount by age bucket</h2>
          <p className="muted">Open since posting date (invoice age), not a due date. Exact published open amounts by company, basis, currency and age bucket. Each company, basis and currency group uses its own relative scale; currencies and amount bases are never combined.</p>
        </div>
      </div>
      {series.slice(0, drawn).map((item) => {
        const scale = Math.max(0, ...item.rows.map((row) => String(row.total_text ?? '').split('.')[1]?.length ?? 0));
        const magnitudes = item.rows.map((row) => exactMagnitude(row.total_text ?? '0', scale));
        const max = magnitudes.reduce((largest, value) => {
          const magnitude = value < 0n ? -value : value;
          return magnitude > largest ? magnitude : largest;
        }, 0n);
        const results = item.rows.map((row) => resolveReportValue(groupAmountProps(row), { preferences }));
        return (
          <div className="payables-ageing-chart-series" key={item.key} role="group"
            aria-label={`${valueText(item.company_code)} ${basisLabel(item.basis)} ${valueText(item.currency)} age buckets`}>
            <div className="payables-ageing-chart-series-head">
              <h3>{valueText(item.company_code)} · {basisLabel(item.basis)} · {valueText(item.currency)}</h3>
              <p className="muted">age basis {ageBasisText(item.age_basis)} · as of {asOfText(item.as_of)} · each series uses its own relative scale · open since posting date, not a due date</p>
            </div>
            <div className="report-chart-bars" role="group"
              aria-label={`${valueText(item.company_code)} ${basisLabel(item.basis)} ${valueText(item.currency)} age bucket bars`}>
              {item.rows.map((row, index) => {
                const magnitude = magnitudes[index];
                const slice = exactBarSlice(row);
                const active = slice ? sameSlice(filters, slice) : false;
                const result = results[index];
                const display = result.ok ? result.display : result.stateWord;
                const ariaLabel = `${valueText(bucketLabel(row.bucket))} ${display} exact ${valueText(row.total_text)}. Filter rows by company ${valueText(row.company_code)}, basis ${basisLabel(row.basis)}, currency ${valueText(row.currency)}, age bucket ${valueText(bucketLabel(row.bucket))}. Published ${display}, ${valueText(row.line_count)} open lines. ${result.ok ? result.ariaLabel : `${result.stateWord}.`}`;
                const unavailable = slice ? '' : ' This bar cannot filter rows because its company, basis, currency or age bucket is missing or invalid.';
                return (
                  <button
                    type="button"
                    key={`${row.company_code}|${row.basis}|${row.currency}|${row.bucket}|${index}`}
                    className={`rank insightBar report-chart-bar${active ? ' active' : ''}`}
                    aria-pressed={active}
                    disabled={!slice}
                    aria-label={`${ariaLabel}${unavailable}`}
                    title={`${ariaLabel}${unavailable}`}
                    onClick={slice ? () => onSlice(slice) : undefined}
                  >
                    <span>{valueText(bucketLabel(row.bucket))}{' '}</span>
                    <span className="report-chart-bar-track" aria-hidden="true">
                      <i style={{ width: `${barWidth(magnitude, max)}%` }} />
                    </span>
                    <b><span className="report-number-display">{display}</span></b>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {series.length > drawn && <div className="jo-row-parts">
        <span role="status">{drawn} of {series.length} company, basis and currency groups drawn</span>
        <button type="button" onClick={() => setDrawn(drawn + CHART_SERIES)}>Show {Math.min(CHART_SERIES, series.length - drawn)} more</button>
      </div>}
      {groups.some((row) => row.bucket === MIGRATED) && (
        <p className="report-chart-note muted">{bucketLabel(MIGRATED)}: {MIGRATED_NOTE}.</p>
      )}
      <p className="report-chart-note muted">Exact aggregate totals stay separate by company, basis, currency and age bucket. Age is invoice posting age and is never labelled overdue. Select a bucket to filter Coverage and Groups on the server by the complete supported slice; Coverage has no age-bucket field, so the bucket applies to Groups only. With an age-bucket slice active, the chart keeps the loaded pre-bucket groups so another bar replaces the slice.</p>
    </section>
  );
}

function AgeingFilters({ draft, options, onChange, onApply, onClear }) {
  const groups = [
    ['company_code', 'Company', options.companies.map((value) => ({ value, label: value }))],
    ['basis', 'Basis', [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }]],
    ['currency', 'Currency', options.currencies.map((value) => ({ value, label: value }))],
    ['bucket', 'Age bucket', options.buckets.map((value) => ({ value, label: bucketLabel(value) }))],
  ];
  function toggle(key, value) {
    const next = { ...draft };
    if (next[key] === value) delete next[key];
    else next[key] = value;
    onChange(next);
  }
  return (
    <form className="payables-ageing-filters" onSubmit={(event) => { event.preventDefault(); onApply(draft); }}>
      <fieldset>
        <legend>Supported filters</legend>
        {groups.map(([key, label, list]) => (
          <div className="payables-ageing-filter" key={key} role="group" aria-label={`${label} filter`}>
            <span className="payables-ageing-filter-label">{label}</span>
            {list.length === 0 && <span className="payables-ageing-filter-empty">No values loaded.</span>}
            {list.map((option) => (
              <button
                type="button"
                key={option.value}
                className={`chip${draft[key] === option.value ? ' active' : ''}`}
                aria-pressed={draft[key] === option.value}
                onClick={() => toggle(key, option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        ))}
        <p className="payables-ageing-filter-hint">Company, basis and currency filter Coverage and Groups on the server; an age bucket filters Groups only (Coverage has no bucket field).</p>
      </fieldset>
      <div className="payables-ageing-filter-actions">
        <button type="submit" className="btn primary sm">Apply filters</button>
        <button type="button" className="btn ghost sm" onClick={onClear}>Clear filters</button>
      </div>
    </form>
  );
}

function Page({ view, routeTab = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('payables-ageing');
  const preferences = useReportNumberPreferences();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState(() => sanitizeAgeingFilters(EMPTY_FILTERS));
  const [draft, setDraft] = useState(() => sanitizeAgeingFilters(EMPTY_FILTERS));
  const [search, setSearch] = useState('');
  const [coverageSortChoice, setCoverageSortChoice] = useState(() => sortValue(COVERAGE_DEFAULT_SORT.field, COVERAGE_DEFAULT_SORT.direction));
  const [groupSortChoice, setGroupSortChoice] = useState(() => sortValue(GROUP_DEFAULT_SORT.field, GROUP_DEFAULT_SORT.direction));
  const [chartGroups, setChartGroups] = useState(null);
  const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const lastTabRef = useRef(routeTabOf(routeTab));
  const [pinned, togglePinned] = usePinned('payables-ageing');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const versionRef = useRef(null);
  const scopeRef = useRef(view.companies);
  const filterKey = JSON.stringify(filters);
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurCompanies = groupEur && filters.company_code ? filters.company_code : view.companies;
  const eurSummary = useEurRead(eurTotalsUrl(eurCompanies), eurReload);
  const coverageSort = parseSortValue(coverageSortChoice, COVERAGE_SORT_OPTIONS, COVERAGE_DEFAULT_SORT);
  const groupSort = parseSortValue(groupSortChoice, GROUP_SORT_OPTIONS, GROUP_DEFAULT_SORT);
  const sortKey = `${sortValue(coverageSort.field, coverageSort.direction)}|${sortValue(groupSort.field, groupSort.direction)}`;
  const sorts = { Coverage: coverageSort, Groups: groupSort };

  useEffect(() => {
    const next = routeTabOf(routeTab);
    if (next === lastTabRef.current) return;
    lastTabRef.current = next;
    setTab(next ?? 'overview');
  }, [routeTab]);

  useEffect(() => {
    setDraft(filters);
  }, [filterKey]);

  useEffect(() => {
    // In Group EUR nothing in company currency is read or shown.
    if (groupEur) return undefined;
    const controller = new AbortController();
    controllerRef.current = controller;
    if (scopeRef.current !== view.companies) {
      scopeRef.current = view.companies;
      versionRef.current = null;
      setChartGroups(null);
    }
    setData(null);
    setError(null);
    setLoading(null);
    readSnapshot(view.companies, controller.signal, filters, versionRef.current, sorts).then((result) => {
      if (!controller.signal.aborted) {
        versionRef.current = result.version;
        if (filters.bucket === undefined) setChartGroups(result.groups);
        else setChartGroups((current) => current ?? result.groups);
        setData(result);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) versionRef.current = null;
        setChartGroups(null);
        setError(failure);
        if (isVersionConflict(failure)) setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, filterKey, sortKey, groupEur]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    if (lastTabRef.current === normalized) return;
    lastTabRef.current = normalized;
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  function handleFailure(failure) {
    setError(failure);
    setChartGroups(null);
    if (isVersionConflict(failure)) {
      versionRef.current = null;
      controllerRef.current?.abort();
      setData(null);
    }
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const isCoverage = entity === 'Coverage';
    const rows = isCoverage ? data.coverage : data.groups;
    const hasMore = isCoverage ? data.coverageMore : data.groupsMore;
    if (!hasMore) return;
    setLoading(entity);
    setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, filters,
        isCoverage ? coverageSort : groupSort);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return isCoverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
      // Show the part where the rows just loaded begin.
      if (!controller.signal.aborted) (isCoverage ? coveragePart : groupsPart).showRow(rows.length);
    } catch (failure) {
      if (!controller.signal.aborted) handleFailure(failure);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function applyFilters(nextFilters, options = {}) {
    const clean = sanitizeAgeingFilters(nextFilters);
    setFilters(clean);
    setDraft(clean);
    setSearch('');
    if (options.toRows) changeTab('rows');
  }

  function clearFilters() {
    setFilters({});
    setDraft({});
    setSearch('');
  }

  function applyBarSlice(slice) {
    const clean = sanitizeAgeingFilters(slice);
    if (clean.company_code === undefined || clean.basis === undefined
      || clean.currency === undefined || clean.bucket === undefined) return;
    setChartGroups((current) => current ?? data?.groups ?? null);
    applyFilters(clean, { toRows: true });
  }

  function clearAll() {
    clearFilters();
  }

  const failureKind = error ? classifyServiceFailure(error) : null;
  const failureInfo = ageingFailureInfo(error, error ? failureMessageFor(error, 'Payables Ageing') : null);
  const companies = companyScopeText(view.companies);
  const sliceDescription = describeSlice(filters);
  const dashboardDates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const status = failureInfo ? (
    <ReportStatePanel
      {...failureInfo}
      hint={failureInfo.state === 'unpublished' ? unpublishedEvidence(error) : failureInfo.hint}
      onRetry={failureInfo.state === 'error' && failureKind !== 'access-denied' && failureKind !== 'sign-in'
        ? () => setReload((value) => value + 1)
        : undefined}
      retryLabel="Retry report"
    >
      {failureInfo.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={() => setReload((value) => value + 1)}>Refresh report</button>
      )}
    </ReportStatePanel>
  ) : !data ? (
    <ReportStatePanel state="loading" skeleton="panel" />
  ) : null;
  const scopeBar = (
    <section className="payables-ageing-intro scopeband panel" aria-label="Applied scope">
      <p className="payables-ageing-synthetic">{originText(origin, 'Synthetic aggregate publication · not SAP-certified', 'Aggregate publication · not SAP-certified')}</p>
      <p>{originText(origin, 'This publication stores synthetic aggregate age buckets only.', 'This publication stores aggregate age buckets only.', 'This publication stores aggregate age buckets only. Some data in this system is synthetic.')} No full as-of reconstruction from cash, credits and clearing events; no due-date ageing; whether AR is in the first finance pack is unclear. Age basis and as-of date are shown verbatim as published, never defaulted or inferred. Currencies and amount bases are never combined; no reporting-currency or group total is shown. Group EUR is converted by the server and has its own view; nothing is converted or combined in the browser.</p>
      <p>Invoice age — open since posting date; never a due date and never labelled overdue. Normal vendor items match FBL1N and form the payable; standard SAP special G/L items are shown separately and are never treated as Jones down-payment chains. Due-date ageing is unavailable (payment terms, baseline date and net due date are not loaded). Finance decision 0.9 sets the invoice-age basis and remains pending when no age basis is published.</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this as-of publication.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <EurSwitch value="company" available={Boolean(eurSummary.data)}
        reason={eurSummary.loading ? 'Checking whether EUR is available'
          // A EUR refusal gives its own reason; any other "not published" means there is nothing to show in EUR.
          : eurReason(!eurRefused(eurSummary.error) && isUnpublishedFailure(eurSummary.error) ? EUR_NOTHING_PUBLISHED : eurSummary.error)}
        onChange={(next) => onGroupEurChange?.(next === 'eur')} />
      {data && <p className="payables-ageing-version">{data.version === null
        ? 'No row version was returned for this empty company scope; publication state and age basis are unknown.'
        : `Data version ${data.version}`}</p>}
    </section>
  );
  const hasData = Boolean(data);
  const searchNeedle = search.trim().toLowerCase();
  const matchSearch = (row) => {
    if (!searchNeedle) return true;
    return [
      row.company_code, row.basis, row.currency, row.bucket, row.age_basis, row.as_of,
      row.source_rows, row.open_rows, row.cleared_rows, row.eligible_rows, row.zero_open_rows,
      row.total_text, row.line_count,
    ].some((value) => searchable(value).includes(searchNeedle));
  };
  const sortedCoverage = hasData
    ? sortRows(data.coverage, coverageSort, COVERAGE_FIELD_TYPES, COVERAGE_TIE_BREAKERS) : [];
  const sortedGroups = hasData
    ? sortRows(data.groups, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : [];
  const shownCoverage = sortedCoverage.filter(matchSearch);
  const shownGroups = sortedGroups.filter(matchSearch);
  const partKey = [data?.version, searchNeedle, JSON.stringify(filters)].join('|');
  const coveragePart = useRowPart(shownCoverage, `${partKey}|${coverageSortChoice}`);
  const groupsPart = useRowPart(shownGroups, `${partKey}|${groupSortChoice}`);
  const chartSource = chartGroups ?? data?.groups ?? null;
  const sortedChartGroups = chartSource
    ? sortRows(chartSource, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : null;
  const groupSortPartial = Boolean(data?.groupsMore && groupSort.field === 'total_text');
  const asOfValues = data ? [...new Set([...data.coverage, ...data.groups]
    .map((row) => row.as_of).filter((value) => value !== null && value !== undefined && value !== ''))] : [];
  const ageBasisValues = data ? [...new Set([...data.coverage, ...data.groups]
    .map((row) => row.age_basis).filter((value) => value !== null && value !== undefined && value !== ''))] : [];
  const asOfDescription = asOfValues.length === 1
    ? asOfValues[0]
    : 'as-of date per coverage and group row, as published';
  const ageBasisDescription = ageBasisValues.length > 0
    ? (ageBasisValues.length === 1 ? ageBasisValues[0] : 'Per row as published')
    : 'Finance basis decision pending (no age basis published)';
  const asOfDefinition = asOfValues.length > 0
    ? (asOfValues.length === 1 ? asOfValues[0] : 'Per row as published')
    : 'Not returned';

  const options = {
    companies: data ? [...new Set([...data.coverage, ...data.groups]
      .map((row) => row.company_code).filter(Boolean))].sort() : [],
    currencies: data ? [...new Set([...data.coverage, ...data.groups]
      .map((row) => row.currency).filter(Boolean))].sort() : [],
    buckets: data ? [...new Set(data.groups.map((row) => row.bucket).filter(Boolean))].sort() : [],
  };
  for (const [key, optionKey] of [['company_code', 'companies'], ['currency', 'currencies'], ['bucket', 'buckets']]) {
    const value = filters[key];
    if (typeof value === 'string' && !options[optionKey].includes(value)) options[optionKey].push(value);
  }
  for (const optionKey of ['companies', 'currencies', 'buckets']) options[optionKey].sort();
  const appliedChips = Object.entries(filters).map(([key, value]) => ({
    key,
    text: `${FILTER_LABELS[key]}: ${displayFilterValue(key, value)}`,
    onClear: () => applyFilters({ ...filters, [key]: undefined }),
    clearLabel: `Remove ${FILTER_LABELS[key]} filter`,
  }));
  const hasFilters = Object.keys(filters).length > 0;
  const filterBar = (
    <AgeingFilters
      draft={draft}
      options={options}
      onChange={setDraft}
      onApply={(next) => applyFilters(next)}
      onClear={clearFilters}
    />
  );

  const overview = (
    <>
      {status}
      {data && <section className="payables-ageing-section" aria-labelledby="payables-ageing-coverage-heading">
        <div className="payables-ageing-section-heading">
          <h2 id="payables-ageing-coverage-heading">Coverage by company, basis and currency</h2>
          {data.version !== null && <button type="button" className="payables-ageing-more" onClick={() => loadMore('Coverage')}
            disabled={!data.coverageMore || !!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
        </div>
        <SortByControl
          idPrefix="payables-coverage-sort"
          label="Sort coverage rows by"
          value={coverageSortChoice}
          onChange={setCoverageSortChoice}
          options={COVERAGE_SORT_OPTIONS}
        />
        <p className="payables-ageing-table-hint">Age basis and as-of date are shown exactly as each published row returned them. When no age basis is published the row shows Finance basis decision pending; no age basis is assumed or filled in. Coverage is published by company, basis and currency; {hasFilters ? coverageSliceSentence(filters) : 'age buckets are only in Groups.'}</p>
        <CoverageTable rows={coveragePart.rows} emptyMessage={data.coverage.length > 0 && searchNeedle
          ? 'No loaded coverage rows match this loaded-row search.'
          : hasFilters
            ? 'No coverage rows were returned for the applied slice. Empty rows do not establish a zero open position or a published age basis.'
            : undefined} />
        <RowPartPager part={coveragePart} noun="Coverage rows" />
        {loading && <p role="status" className="payables-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
      </section>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && <section className="payables-ageing-section" aria-labelledby="payables-ageing-groups-heading">
        <div className="payables-ageing-section-heading">
          <h2 id="payables-ageing-groups-heading">Age-bucket groups</h2>
          {data.version !== null && <button type="button" className="payables-ageing-more" onClick={() => loadMore('Groups')}
            disabled={!data.groupsMore || !!loading}>{loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
        </div>
        <SortByControl
          idPrefix="payables-groups-sort"
          label="Sort age-bucket groups by"
          value={groupSortChoice}
          onChange={setGroupSortChoice}
          options={GROUP_SORT_OPTIONS}
        />
        {groupSortPartial && (
          <p role="note" className="payables-ageing-sort-note">
            Total sorting applies to the {data.groups.length} loaded group rows; more rows are available with More groups.
          </p>
        )}
        <p className="payables-ageing-table-hint">Groups by company, basis, currency and bucket. Exact published total_text and line_count are shown as returned; rows are not summed, netted, converted or combined across currencies or buckets. Age basis and as-of date appear verbatim as published.</p>
        <GroupsTable rows={groupsPart.rows} emptyMessage={data.groups.length > 0 && searchNeedle
          ? 'No loaded age-bucket groups match this loaded-row search.'
          : hasFilters
            ? 'No age-bucket groups were returned for the applied slice. Empty rows do not establish a zero open amount or line count.'
            : undefined} />
        <RowPartPager part={groupsPart} noun="Age-bucket groups" />
        {loading && <p role="status" className="payables-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
      </section>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      <section className="payables-ageing-section" aria-label="Exports">
        <h2>Exports</h2>
        <ReportStatePanel state="unsupported" title="Export not available" reason={AGEING_EXPORTS_REASON} />
        <p className="payables-ageing-table-hint">Applied export scope: company scope {companies}; report filters: {sliceDescription}. No export function exists, so no file is produced and no unfiltered or wider extract is offered.</p>
      </section>
    </>
  );

  const targetCompanies = filters.company_code
    ? [filters.company_code]
    : view.companies === 'all' ? null : String(view.companies ?? '').split(',').filter(Boolean);
  const coverageItems = [];
  if (data && data.version !== null) {
    data.coverage.forEach((row, index) => {
      coverageItems.push({
        code: row.company_code,
        state: row.age_basis ? 'ready' : 'partial',
        stateLabel: row.age_basis ? 'Published' : 'Age basis pending',
        detail: `${basisLabel(row.basis)} · ${row.currency} · age basis ${ageBasisText(row.age_basis)} · as of ${asOfText(row.as_of)} · ${valueText(row.open_rows)} open rows · row ${index + 1}`,
      });
    });
    if (targetCompanies && !data.coverageMore) {
      const seen = new Set(data.coverage.map((row) => row.company_code).filter(Boolean));
      for (const code of targetCompanies) {
        if (seen.has(code)) continue;
        coverageItems.push({
          code,
          state: 'missing',
          stateLabel: 'No coverage row returned',
          detail: `No coverage row was returned for this company in the applied slice${filters.bucket ? ' (Coverage has no age-bucket field)' : ''}; absence does not establish zero or a published age basis.`,
        });
      }
    }
  }
  const coverageReporting = data && data.version !== null
    ? new Set(data.coverage.map((row) => row.company_code).filter(Boolean)).size
    : undefined;
  const totalCompanies = targetCompanies ? targetCompanies.length : accessibleTotal;
  const coverage = data ? (data.version !== null ? {
    reporting: coverageReporting,
    total: totalCompanies || undefined,
    note: `Published aggregate coverage by company, basis and currency with age basis, as-of date and row counts. Age basis and as-of date are shown verbatim as published. ${coverageSliceSentence(filters)}`,
    items: coverageItems,
  } : {
    note: 'No row version was returned for this empty company scope; publication state and age basis are unknown.',
    items: [],
  }) : undefined;

  let serviceState;
  if (failureInfo?.state === 'unpublished') serviceState = 'unpublished';
  else if (failureInfo?.state === 'stale') serviceState = 'version-changed';
  else if (failureInfo?.state === 'denied') serviceState = 'access-denied';
  else if (failureInfo?.state === 'sign-in') serviceState = 'sign-in';
  else if (failureInfo) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const figure = data ? (
    <div className="payables-ageing-figure">
      <p className="eyebrow">Invoice age · open since posting date</p>
      <p className="payables-ageing-figure-value">{ageBasisDescription}</p>
      <p className="muted">As of: {datedText(asOfDescription)}</p>
      <p className="muted">Aggregate groups only; no due-date implication. Due-date ageing is unavailable and age is never labelled overdue. Normal vendor items match FBL1N; standard SAP special G/L items stay separate and are never Jones down-payment chains. Amounts and bases are never combined.</p>
    </div>
  ) : null;

  const coverageBucketNote = filters.bucket
    ? ' (Coverage has no age-bucket field; bucket applies to Groups only)'
    : '';
  const countDisplay = (value) => {
    const result = resolveReportValue(String(value ?? ''), { role: 'count', preferences });
    return result.ok ? result.display : result.stateWord;
  };
  const resultCount = data ? [
    `Loaded: ${countDisplay(shownCoverage.length)}${searchNeedle ? ` of ${countDisplay(data.coverage.length)}` : ''} coverage rows${coverageBucketNote}${data.coverageMore ? ' (more available)' : ''}`,
    `${countDisplay(shownGroups.length)}${searchNeedle ? ` of ${countDisplay(data.groups.length)}` : ''} age-bucket groups${data.groupsMore ? ' (more available)' : ''}`,
  ].join(' · ') : null;

  if (groupEur) {
    // Basis and currency belong to company and document currency; a company or age bucket filter still applies.
    return (
      <PayablesAgeingEur
        companies={eurCompanies}
        summary={eurSummary}
        reload={eurReload}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        bucket={filters.bucket}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onRows={() => changeTab('rows')}
        frame={{
          ariaLabel: 'Payables Ageing report', reportTitle: 'Payables Ageing', pinned, onTogglePin: togglePinned,
          backLabel: 'Finance & Payables', backHref: '#/area/payables', eyebrow: 'Payables / report',
          availableFilters: ['company_code', 'bucket'], dateSemantics: 'as-of',
          companyLabel: companies, onOpenCompanyPicker: openScopePicker,
          question: 'How long have unpaid invoices been open?', tab, onTabChange: changeTab,
          chips: appliedChips.filter((chip) => ['company_code', 'bucket'].includes(chip.key)),
          onClearFilters: hasFilters ? clearAll : undefined,
          explore: [
            { key: 'invoice-timing', label: 'Invoice Timing', href: '#/report/invoice-timing' },
            { key: 'paid', label: 'Paid', href: '#/report/paid' },
          ],
        }}
      />
    );
  }

  return <div className="payables-ageing">
    <style>{styles}{eurPartStyles}</style>
    <ReportFrame
      ariaLabel="Payables Ageing report"
      reportTitle="Payables Ageing"
      pinned={pinned}
      onTogglePin={togglePinned}
      backLabel="Finance & Payables"
      backHref="#/area/payables"
      eyebrow="Payables / report"
      definition={PAYABLES_AGEING_NOTES.definition}
      calculation={[
        ...calculationLines(PAYABLES_AGEING_NOTES),
        { label: 'Invoice age', text: AGEING_CONTRACT_FACTS.invoiceAge },
        { label: 'Normal and special G/L', text: AGEING_CONTRACT_FACTS.specialGl },
        { label: 'Due-date ageing', text: AGEING_CONTRACT_FACTS.dueDate },
        { label: 'FBL1N and Finance 0.9', text: AGEING_CONTRACT_FACTS.fbl1n },
      ]}
      definitionDetails={[
        { label: 'Age basis', text: ageBasisDescription },
        { label: 'As of', text: asOfDefinition },
        { label: 'Publication', text: originText(origin, 'Synthetic aggregate publication · not SAP-certified', 'Aggregate publication · not SAP-certified') },
        { label: 'Invoice age wording', text: AGEING_CONTRACT_FACTS.invoiceAge },
        { label: 'Normal and special G/L', text: AGEING_CONTRACT_FACTS.specialGl },
        { label: 'Due-date ageing', text: AGEING_CONTRACT_FACTS.dueDate },
        { label: 'FBL1N relation', text: AGEING_CONTRACT_FACTS.fbl1n },
      ]}
      availableFilters={['company_code', 'basis', 'currency', 'bucket']}
      dateSemantics="as-of"
      asOf={asOfDescription}
      serviceState={serviceState === 'unpublished' ? undefined : serviceState}
      dataVersion={data?.version ?? undefined}
      companyLabel={companyScopeText(view.companies)}
      onOpenCompanyPicker={openScopePicker}
      currencyModes={['DOCUMENT', 'LOCAL']}
      basisNote="Company and document currencies stay separate. The currency button also offers Group EUR, converted by the server, where it has it."
      question="How long have unpaid invoices been open?"
      explanation="Invoice age — open since posting date. Only documents of the loaded year are included, so unpaid invoices from earlier years are missing. Open supplier invoice balances aged by posting date into whole-day buckets. Age does not imply a missed due date and is never labelled overdue. Normal vendor items match FBL1N and form the payable; standard SAP special G/L items are shown separately and are never Jones down-payment chains. Due-date ageing is unavailable pending source fields. Aggregate groups only; age basis and as-of date are shown verbatim, Finance decision 0.9 sets the invoice-age basis and is shown as pending when not published, and bases, currencies and buckets are never combined."
      coverage={coverage}
      scopeBar={scopeBar}
      tab={tab}
      onTabChange={changeTab}
      chips={appliedChips}
      filterBar={filterBar}
      onClearFilters={(appliedChips.length || search || draft.company_code || draft.basis || draft.currency || draft.bucket) ? clearAll : undefined}
      search={{
        label: 'Search loaded rows',
        value: search,
        onChange: setSearch,
        placeholder: 'Search loaded coverage and group rows',
        hint: 'Searches only the rows already loaded on this page; the service has no free-text search contract.',
      }}
      chart={sortedChartGroups ? <AgeingChart groups={sortedChartGroups} filters={filters} onSlice={applyBarSlice} /> : undefined}
      figure={figure}
      resultCount={resultCount}
      exportAction={<span className="tag">On-screen only</span>}
      explore={[
        { key: 'invoice-timing', label: 'Invoice Timing', href: '#/report/invoice-timing' },
        { key: 'paid', label: 'Paid', href: '#/report/paid' },
      ]}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={data && data.version !== null
        ? <>Source: published payables ageing · {originText(origin, 'Synthetic aggregate publication, not SAP-certified', 'Aggregate publication, not SAP-certified')} · Version {data.version} · Read only · subject to reconciliation</>
        : `Source: published payables ageing · ${originText(origin, 'Synthetic aggregate publication, not SAP-certified', 'Aggregate publication, not SAP-certified')} · Read only · subject to reconciliation`}
    />
  </div>;
}

export default { id: 'payables-ageing', title: 'Payables Ageing', order: 71, area: 'payables', kind: 'report', Page };
