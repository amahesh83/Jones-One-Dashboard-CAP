// Needs you: the action queue over published exception checks. Today the only check is the
// incomplete-invoice-origin publication (IncompleteOriginService Groups/Coverage). Amounts are
// shown as the exact returned text and never parsed, rounded, summed or converted here; the
// queue count is the number of returned Group rows, and an unpublished check is shown as
// unavailable, never as zero. The shell wires this component (nav badge, route, Home and area
// panels); fetchNeedsYou is the shared helper those surfaces consume.
import { useEffect, useState } from 'react';
import styles from './needs-styles.js';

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

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function isUnpublished(failure) {
  return failure?.status === 424 || failure?.code === 'SourceNotPublished';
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
export async function fetchNeedsYou(view, signal) {
  if (!view?.companies) return null;
  let snapshot;
  try {
    snapshot = await readSnapshot(view.companies, signal);
  } catch (failure) {
    if (isUnpublished(failure)) return null;
    if (isVersionConflict(failure)) {
      return { state: 'refresh', count: null, version: null, groups: [], groupsByCompany: {}, coverage: [] };
    }
    throw failure;
  }
  const groupsByCompany = {};
  for (const row of snapshot.groups) {
    (groupsByCompany[row.company_code] ??= []).push(row);
  }
  if (snapshot.version === null) {
    return {
      state: 'unknown', count: null, version: null,
      groups: snapshot.groups, groupsByCompany, coverage: snapshot.coverage,
    };
  }
  return {
    state: 'published', count: snapshot.groups.length, version: snapshot.version,
    groups: snapshot.groups, groupsByCompany, coverage: snapshot.coverage,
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

function GroupsTable({ rows }) {
  return <>
    <p className="needs-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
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

// One coverage segment per returned Coverage row, verbatim: source rows are listed, never added up.
function CoverageLine({ coverage }) {
  if (!coverage.length) return null;
  const line = coverage.map((row) => `${valueText(row.company_code)} ${valueText(row.basis)} ${valueText(row.currency)} — ${valueText(row.source_rows)} source row${row.source_rows === 1 ? '' : 's'}`).join(' · ');
  return <p className="needs-coverage">Coverage: {line}</p>;
}

export function NeedsYouPage({ view, onNavigate }) {
  const [result, setResult] = useState(undefined);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!view?.companies) {
      setResult(null);
      setError(null);
      return undefined;
    }
    const controller = new AbortController();
    setResult(undefined);
    setError(null);
    fetchNeedsYou(view, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [view, reload]);

  const refresh = () => setReload((value) => value + 1);
  const chosen = Boolean(view?.companies);
  const companies = !chosen ? '' : view.companies === 'all'
    ? 'All accessible companies' : view.companies.split(',').join(', ');
  const published = result?.state === 'published' ? result : null;

  return <section className="needs-you" aria-label="Needs you">
    <style>{styles}</style>
    <div className="needs-head">
      <p className="eyebrow">Action queue</p>
      <h1>Needs you</h1>
      <p className="needs-sub">Published exception checks for the selected scope. A check that has not been
        published is shown as unavailable, never as zero.</p>
    </div>

    {!chosen && <div className="card needs-card" role="status">
      <span className="sem"><span className="dot" aria-hidden="true" />No scope selected</span>
      <h2>Choose a scope to check</h2>
      <p>Choose one or more company codes, or opt in to all companies, and this queue will check the published
        incomplete-origin groups for that scope. Until a scope is chosen nothing is checked and no count is shown.</p>
    </div>}

    {chosen && error && <div className="needs-error" role="alert">
      <p>Needs you could not be loaded: {error.message}. </p>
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
          incomplete-origin groups for this scope. That checked-empty result is different from the check being
          unavailable, and it is not inferred from any amount.</p>
        <CoverageLine coverage={published.coverage} />
      </div> : <>
        <p className="needs-summary-line">
          <span className="sem warn"><span className="dot warn" aria-hidden="true" />Needs attention</span>
          {published.count} incomplete-origin group{published.count === 1 ? '' : 's'} need{published.count === 1 ? 's' : ''} attention
        </p>
        <GroupsTable rows={published.groups} />
        <CoverageLine coverage={published.coverage} />
        <p className="needs-note">Amounts are shown exactly as published and are not combined here; an em dash means the
          service returned no value for that total. Each group is missing at least one of its expected origins.</p>
        {typeof onNavigate === 'function' && <div className="needs-actions">
          <button type="button" className="btn primary" onClick={() => onNavigate('invoiced')}>Open Invoiced report</button>
        </div>}
      </>}
    </>}
  </section>;
}
