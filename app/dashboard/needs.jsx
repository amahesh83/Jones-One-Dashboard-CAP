// Action centre (route #/needs, historic name Needs you): the action queue over published
// exception checks. Today the only check wired to a published service is the
// incomplete-invoice-origin publication (IncompleteOriginService Groups/Coverage/GroupsEur).
// In company currency amounts are shown as the exact returned text and never parsed, rounded,
// summed or converted here; in Group EUR the server converts and adds (GroupsEur) and the browser
// only formats. The queue count is the number of returned Group rows, and an unpublished check is
// shown as unavailable, never as zero. The shell wires this component (nav badge, route, Home and
// area panels); fetchNeedsYou is the shared helper those surfaces consume.
//
// The Jones One Action centre adds issue categories and a ranked Overdue by company panel.
// Categories whose measures are not published are listed as awaiting data, never as zero; any
// data supplied by the shell/adapters through the optional actionData prop is rendered with
// its own state and suppression respects the optional roles list.
//
// Role contract for the shell integration owner:
//   <NeedsYouPage view onNavigate actionData roles density />
//   - roles: the authenticated DASH_* role names from the shell's companies/myAccess() fetch
//     (the same array Settings receives as accessRoles). Missing, null, loading or empty roles
//     fail safe to the viewer-only baseline: DASH_Viewer categories remain, while roles above
//     viewer (for example DASH_Analyst for projects-margin) stay withheld until supplied.
//     The existing role hierarchy applies; this component never changes role definitions.
//   - density: optional 'relaxed' | 'compact'; when omitted the saved device preference
//     (jod-density) is read so Settings' Spacing choice applies here too.
//   - actionData.categories may supply counts/states as adapters become available. It never
//     replaces a category's authorised role list or explicit report destination.
//   - onNavigate(pageId, options) uses the shell's existing binding; only the supported
//     { focusReportHeading: true } option is passed. The shell keeps company/period scope in
//     its own state, so compatible scope survives navigation.
//
// Every category destination is an explicit registered route with its business meaning and
// supported filters confirmed against registry.js and the report contracts:
//   unresolved-origin   -> Invoiced (#/report/invoiced): origin is a supported Lines filter,
//                          but unresolved-origin is a missing-origin group check, not a PO/
//                          NON_PO origin value, so no unsupported slice is invented.
//   overdue-orders      -> PO Overview (#/report/po-overview): no overdue-only filter exists;
//                          the report states its own dimensions and availability.
//   commitments-over-90 -> Commitment Ageing (#/report/commitment-ageing): published age
//                          buckets (0-30, 31-60, 61-90, 91+); no unsupported route slice is set.
//   publication-gaps    -> Information (#/information): authorised publication coverage and
//                          measure metadata; it is not a data report.
//   projects-margin     -> the draft Project margin report is registered, but forecast
//                          margin is not published, so no forecast action is offered and an
//                          explanation is shown (never routed to Invoiced).
// Unknown/unresolved invoice origin is explained separately from a valid No PO direct invoice.
import { useEffect, useRef, useState } from 'react';
import { entryFor, pageReadiness } from './registry.js';
import styles from './needs-styles.js';
import { noStop } from './sentence.js';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, useEurProbe } from './eur-figures.jsx';
import { IncompleteOriginEurControl, OriginEurAmount } from './incomplete-origin-eur.jsx';
import { originEurProbeRequest, readOriginEur } from './incomplete-origin-eur.js';
import { useIsPublished } from './data-origin.js';

const SERVICE = 'odata/v4/incomplete-origin/';
const PAGE_SIZE = 200;
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'missing_origins',
  'expected_origins', 'po_total', 'non_po_total', 'total_text'];
const COVERAGE_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'source_rows'];
const ORDER = 'company_code,basis,currency';

function listUrl(entity, companies, skip, version) {
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${ORDER}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

function conflictError(message) {
  return Object.assign(new Error(message), { code: 'VersionChanged' });
}

async function readPage(entity, companies, skip, version, signal) {
  const response = await fetch(listUrl(entity, companies, skip, version), { signal });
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
    throw conflictError(`The service returned ${entity} rows from different or unknown versions.`);
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readAll(entity, companies, version, signal) {
  let rows = [];
  let expected = version;
  let page;
  do {
    page = await readPage(entity, companies, rows.length, expected, signal);
    if (expected === null) expected = page.version;
    rows = rows.concat(page.rows);
  } while (page.more && expected !== null);
  return { rows, version: expected ?? page.version };
}

// Coverage is read first so its version pins the Groups paging, exactly as the People snapshot
// pins its groups; when Coverage returns no versioned rows, Groups supplies the version and
// Coverage is re-read pinned to it.
async function readSnapshot(companies, signal) {
  let coverage = await readAll('Coverage', companies, null, signal);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readAll('Groups', companies, version, signal);
  } else {
    groups = await readAll('Groups', companies, null, signal);
    version = groups.version;
    if (version !== null) coverage = await readAll('Coverage', companies, version, signal);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw conflictError('Coverage and groups did not come from the same snapshot version.');
  }
  return { version, coverage: coverage.rows, groups: groups.rows };
}

const EUR_REFUSALS = new Set(['EurNotAvailable', 'EurHeldBack']);

function isVersionConflict(failure) {
  if (failure?.code === 'RateTypeChanged') return false;
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function isUnpublished(failure) {
  if (failure?.code === 'SourceNotPublished') return true;
  return failure?.status === 424 && !EUR_REFUSALS.has(failure?.code);
}

// The published incomplete-origin check for one view { companies }, for the nav badge, the Home
// and area panels, and this page. Contract for callers:
// - null when there is no view or the check is not published for this selection (424). Show no
//   badge and never a zero: unknown is not checked-empty.
// - { state: 'refresh', count: null, ... } when the pages mixed versions (409 or mixed rows):
//   ask for a refresh; never badge a count from mixed versions.
// - { state: 'unknown', count: null, ... } when no versioned row came back at all.
// - { state: 'published', count, version, groups, groupsByCompany, coverage } otherwise, where
//   count is the number of Group rows returned across all pages. Counting returned rows is the
//   only arithmetic: amounts are never parsed, summed or derived from here.
// Any other failure (network, 403, 5xx, abort) is thrown with its status/code attached.
// `eur` reads IncompleteOriginService.GroupsEur with Coverage instead of the company-currency Groups;
// `expectedRateType` is the type already shown, so a changed setting is refused, never mixed.
export async function fetchNeedsYou(view, signal, { eur = false, expectedRateType = null } = {}) {
  if (!view?.companies) return null;
  let snapshot;
  try {
    snapshot = eur
      ? await readOriginEur(view.companies, signal, { expectedRateType })
      : await readSnapshot(view.companies, signal);
  } catch (failure) {
    if (isUnpublished(failure)) return null;
    if (isVersionConflict(failure)) {
      return {
        state: 'refresh', count: null, version: null, groups: [], groupsByCompany: {}, coverage: [],
        eur, rateType: null,
      };
    }
    throw failure;
  }
  const groupsByCompany = {};
  for (const row of snapshot.groups) {
    (groupsByCompany[row.company_code] ??= []).push(row);
  }
  const rateType = snapshot.rateType ?? null;
  if (snapshot.version === null) {
    return {
      state: 'unknown', count: null, version: null,
      groups: snapshot.groups, groupsByCompany, coverage: snapshot.coverage, eur, rateType,
    };
  }
  return {
    state: 'published', count: snapshot.groups.length, version: snapshot.version,
    groups: snapshot.groups, groupsByCompany, coverage: snapshot.coverage, eur, rateType,
  };
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

// Verbatim service text; a null total is shown as an em dash, never as 0.
function valueText(value) {
  return value === null || value === undefined ? '—' : String(value);
}

const ICON_PATHS = {
  layers: 'm3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  invoice: 'M4 2h11l5 5v15H4zM14 2v6h6M8 12h8M8 16h6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6M9 16h3',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  right: 'm9 6 6 6-6 6',
};

function TaskIcon({ name }) {
  return <svg className="needs-ico" viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICON_PATHS[name] ?? ICON_PATHS.info} />
  </svg>;
}

const ROLE_IMPLIES = {
  DASH_Viewer: [],
  DASH_Analyst: ['DASH_Viewer'],
  DASH_Technical: ['DASH_Analyst', 'DASH_Viewer'],
  DASH_Admin: ['DASH_Technical', 'DASH_Analyst', 'DASH_Viewer'],
};

const VIEWER_ROLE = 'DASH_Viewer';

// Fail closed: a missing, loading, null or empty role list uses the viewer-only baseline so
// DASH_Viewer categories remain visible while protected/analyst categories stay withheld.
// Explicit non-empty role lists apply the approved hierarchy exactly.
export function rolesAllow(requiredRoles, roles) {
  const required = Array.isArray(requiredRoles)
    ? requiredRoles.filter((role) => typeof role === 'string' && role !== '')
    : [];
  if (required.length === 0) return true;
  const supplied = Array.isArray(roles)
    ? roles.filter((role) => typeof role === 'string' && role !== '')
    : [];
  const effective = supplied.length > 0 ? supplied : [VIEWER_ROLE];
  const held = new Set();
  for (const role of effective) {
    held.add(role);
    for (const implied of ROLE_IMPLIES[role] ?? []) held.add(implied);
  }
  return required.some((role) => held.has(role));
}

// A destination is usable only when it resolves to a registered, ready non-admin route.
function validatedDestination(reportId) {
  if (typeof reportId !== 'string' || reportId === '') return null;
  const entry = entryFor(reportId);
  if (!entry || entry.kind === 'admin' || pageReadiness(entry) !== 'ready') return null;
  return entry.id;
}

// Approved issue categories. Categories whose measure contract is not wired yet keep their
// definition here and render as awaiting data, never as a zero count. The shell may pass
// actionData.categories with published counts or statuses as adapters become available.
export const ACTION_CATEGORY_DEFS = [
  {
    id: 'projects-margin', label: 'Projects losing margin', detail: 'Forecast down 2+ percentage points',
    icon: 'layers', tone: 3, roles: ['DASH_Analyst'], reportId: null,
    why: 'A project appears when its forecast margin is at least 2 percentage points below its budget margin.',
    investigate: 'The draft Project margin report is registered and published, but forecast margin is not published yet. Use Projects & Margins for the draft Project margin report and the published down payment chain reports.',
    unavailable: 'Project forecast margin is not published for this scope yet; no project count is shown. The draft Project margin report is available separately.',
    destinationUnavailable: 'Project forecast margin is not published yet; the draft Project margin report exists (Project margin (draft)), but no report action is offered for this category.',
  },
  {
    id: 'unresolved-origin', label: 'Unresolved invoice origins', detail: 'Check the source document',
    icon: 'invoice', tone: 2, roles: ['DASH_Viewer'], reportId: 'invoiced',
    why: 'Each incomplete-origin group is missing at least one expected invoice origin for its company, basis and currency. Unknown origin means the source document could not be classified and needs investigation; No PO is a valid direct invoice origin and is not the same as unknown.',
    investigate: 'Open the Invoiced report for the affected company, basis and currency and check the missing origins against the source document. An unresolved record can require investigation while a valid direct invoice does not.',
  },
  {
    id: 'overdue-orders', label: 'Overdue orders', detail: 'Inspect outstanding deliveries',
    icon: 'clock', tone: 1, roles: ['DASH_Viewer'], reportId: 'po-overview',
    why: 'An order appears when its delivery is later than the configured overdue tolerance on the published date.',
    investigate: 'Open PO Overview and inspect its published commitment, ageing and lifecycle views for the affected company; overdue orders are not relabelled as open.',
    unavailable: 'An overdue-order measure is not published for this scope yet; open orders are not relabelled as overdue.',
  },
  {
    id: 'commitments-over-90', label: 'Commitments over 90 days', detail: 'Open orders older than 90 days',
    icon: 'orders', tone: 4, roles: ['DASH_Viewer'], reportId: 'commitment-ageing',
    why: 'An order appears when it is still open and its PO document date is more than 90 days before the snapshot date.',
    investigate: 'Open Commitment Ageing and inspect the published 91+ day bucket for the affected company (buckets are 0-30, 31-60, 61-90 and 91+).',
    unavailable: 'No over-90-day task summary is wired for this queue yet; use Commitment Ageing for the published buckets.',
  },
  {
    id: 'publication-gaps', label: 'Publication gaps', detail: 'Check publication coverage',
    icon: 'alert', tone: 5, roles: ['DASH_Viewer'], reportId: 'information',
    why: 'A company appears when a source needed for the selected scope has no published version or has incomplete coverage.',
    investigate: 'Open Information to review publication coverage and measure metadata for each source.',
    unavailable: 'Publication gaps are not checked on this queue yet; an unavailable source is never counted as zero.',
  },
];

function externalCategory(actionData, id) {
  const source = actionData && typeof actionData === 'object' ? actionData.categories : null;
  if (Array.isArray(source)) return source.find((item) => item && item.id === id) ?? null;
  if (source && typeof source === 'object') return source[id] ?? null;
  return null;
}

function unresolvedState(result, chosen) {
  if (!chosen) return { state: 'no-scope' };
  if (result === undefined) return { state: 'loading' };
  if (result === null) return { state: 'unavailable' };
  if (result.state === 'refresh') return { state: 'refresh' };
  if (result.state === 'unknown') return { state: 'unknown' };
  if (result.state === 'published') {
    return {
      state: 'published', count: result.count, version: result.version,
      coverage: result.coverage, groups: result.groups,
    };
  }
  return { state: 'unavailable' };
}

function categoryStates({ result, chosen, actionData, roles }) {
  return ACTION_CATEGORY_DEFS
    .filter((def) => rolesAllow(def.roles, roles))
    .map((def) => {
      const destination = validatedDestination(def.reportId);
      const identity = {
        id: def.id,
        roles: def.roles,
        reportId: destination,
        destinationAvailable: destination !== null,
      };
      const external = externalCategory(actionData, def.id);
      if (external && typeof external === 'object') {
        const count = Number.isFinite(Number(external.count)) ? Number(external.count) : null;
        const state = external.state === 'published' || (external.state == null && count !== null)
          ? 'published' : (external.state ?? 'unavailable');
        return {
          ...def, ...external, ...identity, state, count,
          tag: external.tag ?? (state === 'unavailable' ? 'Awaiting data' : undefined),
        };
      }
      if (def.id !== 'unresolved-origin') {
        return { ...def, ...identity, state: 'unavailable', tag: 'Awaiting data' };
      }
      const status = unresolvedState(result, chosen);
      return {
        ...def, ...identity, ...status,
        tag: status.state === 'unavailable' ? 'Not published' : undefined,
      };
    });
}

function GroupsTable({ rows }) {
  return <>
    <div className="needs-table-wrap" role="region" aria-label="Incomplete-origin groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="needs-table">
        <caption className="visually-hidden">Published incomplete-origin invoice groups by company, basis and currency, with the
          expected origins, the origins missing, and the PO, non-PO and combined totals exactly as returned</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Missing origins</th><th scope="col">Expected origins</th><th scope="col">PO total</th>
          <th scope="col">Non-PO total</th><th scope="col">Combined total</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.basis)}</td>
          <td>{valueText(row.currency)}</td><td>{valueText(row.missing_origins)}</td>
          <td>{valueText(row.expected_origins)}</td>
          <td className="amount">{valueText(row.po_total)}</td>
          <td className="amount">{valueText(row.non_po_total)}</td>
          <td className="amount">{valueText(row.total_text)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTableEur({ rows, preferences }) {
  return <>
    <div className="needs-table-wrap" role="region" aria-label="Incomplete-origin groups in EUR table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="needs-table">
        <caption className="visually-hidden">Published incomplete-origin invoice groups in group currency EUR by company and
          rate type, with the expected origins, the origins missing, the PO and non-PO totals converted by the server,
          lines and lines without a rate. A missing origin and a line without a rate are never zero.</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Rate type</th>
          <th scope="col">Missing origins</th><th scope="col">Expected origins</th><th scope="col">PO total (EUR)</th>
          <th scope="col">Non-PO total (EUR)</th><th scope="col">Lines</th><th scope="col">Lines without EUR rate</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.rate_type}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.rate_type)}</td>
          <td>{valueText(row.missing_origins)}</td><td>{valueText(row.expected_origins)}</td>
          <td className="amount"><OriginEurAmount row={row} origin="PO" preferences={preferences} /></td>
          <td className="amount"><OriginEurAmount row={row} origin="NON_PO" preferences={preferences} /></td>
          <td className="amount">{valueText(row.lines)}</td>
          <td className="amount">{valueText(row.lines_without_rate)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

// One coverage segment per returned Coverage row, verbatim: source rows are listed, never added up.
function CoverageLine({ coverage }) {
  if (!coverage.length) return null;
  const line = coverage.map((row) => `${valueText(row.company_code)} ${valueText(row.basis)} ${valueText(row.currency)} — ${valueText(row.source_rows)} source row${row.source_rows === 1 ? '' : 's'}`).join(' · ');
  return <p className="needs-coverage">Coverage: {line}</p>;
}

function TaskRow({ category, onNavigate }) {
  const count = Number.isFinite(Number(category.count)) ? Number(category.count) : 0;
  const unit = category.unit ?? '';
  const destination = category.destinationAvailable ? category.reportId : null;
  const canOpen = typeof destination === 'string' && destination !== '' && typeof onNavigate === 'function';
  const copy = <span className="needs-task-copy">
    <strong>{category.label}</strong>
    <small>{category.detail}</small>
  </span>;
  return (
    <li className={`needs-task needs-task-tone-${category.tone ?? 1}`}
      data-destination={destination ?? ''}>
      <div className="needs-task-main">
        <span className="needs-task-badge" aria-hidden="true"><TaskIcon name={category.icon} /></span>
        {canOpen
          ? <button type="button" className="needs-task-open"
            onClick={() => onNavigate(destination, { focusReportHeading: true })}>
            {copy}
          </button>
          : <div className="needs-task-static">{copy}</div>}
        <b className="needs-task-count">{count}{unit ? <small> {unit}</small> : null}</b>
      </div>
      {!destination && category.destinationUnavailable && (
        <p className="needs-task-destination" role="note">{category.destinationUnavailable}</p>
      )}
      <details className="needs-task-detail">
        <summary>Why this task appears</summary>
        <p>{category.why}</p>
        <p><strong>Where to investigate:</strong> {category.investigate}</p>
      </details>
    </li>
  );
}

const OVERDUE_REPORT_ID = 'po-overview';

function OverdueByCompany({ rows, onNavigate }) {
  const destination = validatedDestination(OVERDUE_REPORT_ID);
  const list = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && Number.isFinite(Number(row.late ?? row.count ?? row.overdue)))
    .sort((a, b) => {
      const difference = Number(b.late ?? b.count ?? b.overdue) - Number(a.late ?? a.count ?? a.overdue);
      if (difference !== 0) return difference;
      return String(a.company_code ?? a.name ?? '').localeCompare(String(b.company_code ?? b.name ?? ''));
    })
    .slice(0, 6);
  if (!list.length) {
    return <p className="needs-panel-empty" role="status">Overdue orders by company is not published for this scope yet. No ranking or zero is shown until the overdue-order service provides it.</p>;
  }
  return (
    <ol className="needs-overdue-list">
      {list.map((row) => {
        const late = Number(row.late ?? row.count ?? row.overdue);
        const code = row.company_code ? String(row.company_code) : '';
        const name = row.name ?? row.company_name ?? code ?? 'Company';
        const label = code && name !== code ? `${name} (${code})` : name;
        const copy = <span className="needs-overdue-copy">
          <strong>{label}</strong>
          <small>{late} overdue order{late === 1 ? '' : 's'}{row.rate ? ` · ${row.rate}` : ''}</small>
        </span>;
        return (
          <li key={`${code}|${name}`}>
            {destination && typeof onNavigate === 'function'
              ? <button type="button" className="needs-overdue-row"
                onClick={() => onNavigate(destination, { focusReportHeading: true })}>
                {copy}
                <TaskIcon name="right" />
              </button>
              : <div className="needs-overdue-row needs-overdue-static">
                {copy}
                <small className="needs-overdue-note" role="note">PO Overview is not available, so no overdue-company action is offered.</small>
              </div>}
          </li>
        );
      })}
    </ol>
  );
}

function readStoredDensity() {
  try {
    const value = typeof window !== 'undefined' && window.localStorage
      ? window.localStorage.getItem('jod-density') : null;
    return value === 'compact' ? 'compact' : 'relaxed';
  } catch {
    return 'relaxed';
  }
}

function useDensityPreference(prop) {
  const [stored, setStored] = useState(readStoredDensity);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const sync = () => setStored(readStoredDensity());
    const onStorage = (event) => {
      if (event.key === null || event.key === 'jod-density') sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return prop === 'compact' || prop === 'relaxed' ? prop : stored;
}

export function NeedsYouPage({
  view, onNavigate, actionData, roles, density: densityProp, groupEur = false, onGroupEurChange, numberPreferences,
}) {
  const [result, setResult] = useState(undefined);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const expectedRateTypeRef = useRef(null);
  const density = useDensityPreference(densityProp);
  // AUD-57: nothing is asked of the check or its EUR probe while incomplete-origin has no published data.
  const originPublished = useIsPublished(view?.companies ? 'incomplete-origin' : null, reload);
  const probeRequest = originEurProbeRequest(view?.companies, originPublished);
  const eurProbe = useEurProbe(probeRequest.url, probeRequest.unpublished ? EUR_NOTHING_PUBLISHED : null);
  const probeReloadRef = useRef(null);
  probeReloadRef.current = eurProbe.onRateChanged;
  const probeKey = groupEur ? `${eurProbe.loading}|${eurProbe.rateType ?? ''}` : 'company';
  const probeError = eurProbe.error?.code === 'SourceNotPublished' ? EUR_NOTHING_PUBLISHED : eurProbe.error;

  useEffect(() => { setRateChanged(false); }, [groupEur, view?.companies]);

  useEffect(() => {
    if (!view?.companies) {
      setResult(null);
      setError(null);
      return undefined;
    }
    // AUD-57: wait for publication; when unpublished show the honest state and ask nothing.
    if (originPublished === null) {
      setResult(undefined);
      setError(null);
      return undefined;
    }
    if (!originPublished) {
      setResult(null);
      setError(null);
      return undefined;
    }
    if (groupEur && eurProbe.loading) {
      setResult(undefined);
      setError(null);
      return undefined;
    }
    const controller = new AbortController();
    setResult(undefined);
    setError(null);
    const expectedRateType = groupEur ? (expectedRateTypeRef.current ?? eurProbe.rateType) : null;
    fetchNeedsYou(view, controller.signal, { eur: groupEur, expectedRateType }).then((next) => {
      if (controller.signal.aborted) return;
      if (groupEur && next?.rateType) expectedRateTypeRef.current = next.rateType;
      setResult(next);
    }).catch((failure) => {
      if (controller.signal.aborted) return;
      if (groupEur && failure?.code === 'RateTypeChanged') {
        expectedRateTypeRef.current = null;
        setRateChanged(true);
        probeReloadRef.current?.();
        setReload((value) => value + 1);
        return;
      }
      setError(failure);
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, reload, groupEur, probeKey, originPublished]);

  const refresh = () => { setRateChanged(false); setReload((value) => value + 1); };
  const chosen = Boolean(view?.companies);
  const companies = !chosen ? '' : view.companies === 'all'
    ? 'All accessible companies' : view.companies.split(',').join(', ');
  const published = result?.state === 'published' ? result : null;
  const eurRefusal = Boolean(error && groupEur && eurRefused(error));
  const rateType = result?.rateType ?? eurProbe.rateType ?? null;
  const states = categoryStates({ result, chosen, actionData, roles });
  const activeCategories = states.filter((category) => category.state === 'published' && Number(category.count) > 0);
  const awaitingCategories = states.filter((category) => category.state === 'unavailable'
    && category.id !== 'unresolved-origin');
  const unresolvedCategory = states.find((category) => category.id === 'unresolved-origin');
  const overdueRows = actionData && Array.isArray(actionData.overdueByCompany)
    ? actionData.overdueByCompany : [];

  const issuesMessage = published && published.count === 0
    ? 'No active issue categories in the published checks for this scope.'
    : chosen && !error && result === undefined
      ? 'Issue categories will appear here when the check finishes loading.'
      : 'No active issue categories to list yet.';

  const invoicedDestination = validatedDestination('invoiced');

  return <section className={`needs-you${density === 'compact' ? ' needs-dense' : ''}`}
    aria-label="Action centre" data-density={density}>
    <style>{styles}</style>
    <div className="needs-head">
      <div>
        <p className="eyebrow">Action queue</p>
        <h1>Action centre</h1>
        <p className="needs-sub">Published exception checks for the selected scope. A check that has not been
          published is shown as unavailable, never as zero.</p>
      </div>
      {activeCategories.length > 0 && <span className="needs-category-count">
        {activeCategories.length} active {activeCategories.length === 1 ? 'category' : 'categories'}
      </span>}
    </div>

    {chosen && <div className="needs-eur">
      <IncompleteOriginEurControl groupEur={groupEur} onGroupEurChange={onGroupEurChange}
        available={eurProbe.ready} loading={eurProbe.loading}
        error={eurRefusal ? error : probeError} rateType={rateType} rateChanged={rateChanged}
        showBack={groupEur && Boolean(error) && !eurRefusal} />
    </div>}

    {!chosen && <div className="card needs-card" role="status">
      <span className="sem"><span className="dot" aria-hidden="true" />No scope selected</span>
      <h2>Choose a scope to check</h2>
      <p>Choose one or more company codes, or opt in to all companies, and this queue will check the published
        incomplete-origin groups for that scope. Until a scope is chosen nothing is checked and no count is shown.</p>
    </div>}

    {chosen && error && eurRefusal && <div className="card needs-card" role="status">
      <span className="sem warn"><span className="dot warn" aria-hidden="true" />Group EUR unavailable</span>
      <h2>{eurReason(error)}</h2>
      <p>No figure is shown in Group EUR. Choose Company currency to see the incomplete-origin groups of this
        check, never another currency under a EUR label.</p>
      <button type="button" className="btn" onClick={refresh}>Retry check</button>
    </div>}

    {chosen && error && !eurRefusal && <div className="needs-error" role="alert">
      <p>Action centre could not be loaded: {noStop(error.message)}. </p>
      <button type="button" className="btn" onClick={refresh}>Retry check</button>
    </div>}

    {chosen && !error && result === undefined && <p role="status" className="needs-status">Checking the published incomplete-origin groups…</p>}

    {chosen && !error && result === null && <div className="card needs-card" role="status">
      <span className="sem"><span className="dot" aria-hidden="true" />Not published yet</span>
      <h2>No published exception check is available yet</h2>
      <p>The incomplete-origin check has not been published for this company scope, so there is no queue to
        count. Nothing is shown as zero and no badge is offered for work that has not been checked.</p>
    </div>}

    {chosen && !error && result?.state === 'refresh' && <div className="needs-error" role="alert">
      <span className="sem warn"><span className="dot warn" aria-hidden="true" />Needs refresh</span>
      <p>The published version changed while this check was loading, so groups from mixed versions are withheld
        and no count is shown.</p>
      <button type="button" className="btn" onClick={refresh}>Refresh check</button>
    </div>}

    {chosen && !error && result?.state === 'unknown' && <p role="status" className="needs-status">
      The incomplete-origin service returned no versioned rows for this scope, so whether a check was published
      is unknown. No count is shown.</p>}

    {published && <>
      <p className="needs-version">Data version {published.version} · Applied company scope: <strong>{companies}</strong></p>
      {published.count === 0 ? <div className="card needs-card" role="status">
        <span className="sem good"><span className="dot good" aria-hidden="true" />Checked</span>
        <h2>No incomplete-origin groups need attention</h2>
        <p>The published check was available against data version {published.version} and returned no
          incomplete-origin groups{published.eur ? ' in Group EUR' : ''} for this scope. That checked-empty result is different from the check being
          unavailable, and it is not inferred from any amount.</p>
        {!published.eur && <CoverageLine coverage={published.coverage} />}
      </div> : <>
        <p className="needs-summary-line">
          <span className="sem warn"><span className="dot warn" aria-hidden="true" />Needs attention</span>
          {published.count} incomplete-origin group{published.count === 1 ? '' : 's'} need{published.count === 1 ? 's' : ''} attention
        </p>
      </>}
    </>}

    <div className="needs-centre-grid">
      <div className="panel needs-panel" aria-labelledby="needs-open-heading">
        <div className="needs-panel-head">
          <h2 id="needs-open-heading">Open issues</h2>
          <p className="muted">Counts are independent across categories. Each task explains why it appears and where to investigate.</p>
        </div>
        {activeCategories.length > 0 ? (
          <ul className="needs-task-list">
            {activeCategories.map((category) => (
              <TaskRow key={category.id} category={category} onNavigate={onNavigate} />
            ))}
          </ul>
        ) : <p className="needs-empty-issues">{issuesMessage}</p>}
        {unresolvedCategory && resolvedNote(unresolvedCategory, published) && (
          <p className="needs-origin-note">
            <strong>Unknown origin is not No PO.</strong> A No PO invoice is a valid direct invoice origin; an
            unresolved or unknown origin means the source document could not be classified and needs investigation.
          </p>
        )}
        {awaitingCategories.length > 0 && (
          <div className="needs-unavailable">
            <h3>Awaiting data</h3>
            <ul className="needs-unavailable-list">
              {awaitingCategories.map((category) => (
                <li key={category.id} className={`needs-unavailable-item needs-task-tone-${category.tone ?? 1}`}>
                  <span className="needs-task-badge" aria-hidden="true"><TaskIcon name={category.icon} /></span>
                  <span className="needs-unavailable-copy">
                    <strong>{category.label}</strong>
                    <small>{category.reason ?? category.unavailable}</small>
                  </span>
                  <span className="needs-awaiting-tag">{category.tag ?? 'Awaiting data'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="panel needs-panel" aria-labelledby="needs-overdue-heading">
        <div className="needs-panel-head">
          <h2 id="needs-overdue-heading">Overdue by company</h2>
          <p className="muted">Highest number of orders first</p>
        </div>
        <OverdueByCompany rows={overdueRows} onNavigate={onNavigate} />
      </div>
    </div>

    {published && published.count > 0 && <>
      {published.eur
        ? <GroupsTableEur rows={published.groups} preferences={numberPreferences} />
        : <GroupsTable rows={published.groups} />}
      {!published.eur && <CoverageLine coverage={published.coverage} />}
      <p className="needs-note">{published.eur
        ? 'Amounts are in group currency EUR, converted and added by the server; a missing origin and a line without a rate are never shown as zero. Each row is one company that lacks an expected origin; no combined total is produced.'
        : 'Amounts are shown exactly as published and are not combined here; an em dash means the service returned no value for that total. Each group is missing at least one of its expected origins. Unknown origin is not the same as No PO: a direct invoice without a PO is valid, while an unresolved origin needs investigation in the source document.'}</p>
      {invoicedDestination && typeof onNavigate === 'function' && <div className="needs-actions">
        <button type="button" className="btn primary"
          onClick={() => onNavigate(invoicedDestination, { focusReportHeading: true })}>Open Invoiced report</button>
      </div>}
    </>}
  </section>;
}

// The origin note is shown whenever the unresolved-origin category is part of the published
// checks (active or checked-empty), never as a second copy of an unavailable-state sentence.
function resolvedNote(category, published) {
  return category && published && (category.state === 'published');
}
