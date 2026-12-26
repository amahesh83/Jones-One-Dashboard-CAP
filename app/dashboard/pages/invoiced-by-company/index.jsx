import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { serializeSlice } from '../../report-slice.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
// Invoiced by company (Group finance): per-company invoiced totals from the
// published summary only. Amounts arrive as exact decimal text and are shown
// verbatim, one basis and currency at a time; PO and No PO rows stay separate
// bars. Bar lengths are relative within the selected basis and currency only.
// Inside ReportFrame: the summary bars, chips and selected totals table on
// Overview; every returned summary row with a visible count on Rows; an honest
// unsupported state on Exports (the summary service declares no export).
import { useEffect, useState } from 'react';
import { dated, json, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, sortRows, sortValue } from '../../custom-sort.js';
import { companyAmount, companyCount, groupByCompany } from './present.js';
import styles from './styles.js';
import { isSignInFailure } from '../../service-state.js';
import { datedText } from '../../date-format.js';
import { noStop } from '../../sentence.js';
import { MigrationNote } from '../../migration-note.jsx';

const SERVICE = 'odata/v4/invoiced/';
const PREFIX = 'invoiced-by-company';
const INVOICED_BY_COMPANY_NOTES = notesFor('invoiced-by-company');
const PINS_KEY = 'jod-pinned-reports';
const SORT_OPTIONS = [
  { field: 'total', direction: 'desc', label: 'Amount: highest first' },
  { field: 'total', direction: 'asc', label: 'Amount: lowest first' },
  { field: 'lines', direction: 'desc', label: 'Lines: highest first' },
  { field: 'lines', direction: 'asc', label: 'Lines: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'company_code', direction: 'desc', label: 'Company: Z–A' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
  { field: 'origin', direction: 'asc', label: 'Origin: A–Z' },
];
const DEFAULT_SORT = { field: 'total', direction: 'desc' };
const SORT_FIELD_TYPES = {
  total: 'amount', lines: 'numeric', company_code: 'text', currency: 'text', origin: 'text', basis: 'text',
};
const SORT_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'basis', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
  { field: 'origin', direction: 'asc' },
];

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

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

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

function totalMatchesSearch(item, needle) {
  if (!needle) return true;
  return [
    item.company_code, item.basis, basisLabel(item.basis), item.currency,
    item.origin, originLabel(item.origin), item.total, item.lines,
  ].some((value) => String(value ?? '').toLowerCase().includes(needle));
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

function CompanyBars({ combo, chosenKey, onChoose, effectiveDates }) {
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
        const resolved = companyAmount(item.total, {
          iso: item.currency, basis: item.basis, company: item.company_code,
          effectiveDates, label: `${originLabel(item.origin)} invoiced`,
        });
        const display = resolved.ok ? resolved.display : resolved.stateWord;
        const lineCount = companyCount(item.lines, { label: 'Lines' });
        const label = `${item.company_code} · ${originLabel(item.origin)} ${display}, ${originLabel(item.origin)} source, ${basisLabel(item.basis)} basis, ${item.currency}, ${resolved.ariaLabel}, ${lineCount.ok ? lineCount.accessibleText : lineCount.ariaLabel} lines`;
        return (
          <button type="button" key={key} className={`${PREFIX}-bar`} data-origin={item.origin}
            aria-pressed={chosenKey === key} aria-label={label} title={resolved.ok ? resolved.title : resolved.ariaLabel}
            onClick={() => onChoose(key)}>
            <span className={`${PREFIX}-bar-label`}>{item.company_code} · {originLabel(item.origin)}{' '}</span>
            <span className={`${PREFIX}-bar-track`} aria-hidden="true">
              <span className={`${PREFIX}-bar-fill${magnitude < 0n ? ' negative' : ''}`}
                style={{ width: `${widthPercent(magnitude, largest)}%` }} />
            </span>
            <span className={`${PREFIX}-bar-value amount`}>{display}</span>
          </button>
        );
      })}
    </div>
  );
}

function ExactTable({ rows, caption, effectiveDates }) {
  const groups = groupByCompany(rows);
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
          {groups.map((group, index) => (
            <tbody key={`${group.company_code}-${index}`} data-company={group.company_code}>
              <tr className={`${PREFIX}-company-parent`}>
                <th scope="rowgroup" colSpan={6}>
                  <span>{group.company_code}</span>
                  <span className={`${PREFIX}-company-children-note`}> · basis, currency and origin children only; no mixed or cross-currency total</span>
                </th>
              </tr>
              {group.rows.map((item) => (
                <tr key={keyOf(item)}>
                  <td>{item.company_code}</td>
                  <td>{basisLabel(item.basis)}</td>
                  <td>{item.currency}</td>
                  <td>{originLabel(item.origin)}</td>
                  <td className="amount"><ReportNumber result={companyAmount(item.total, {
                    iso: item.currency, basis: item.basis, company: item.company_code,
                    effectiveDates, label: `${originLabel(item.origin)} invoiced`,
                  })} /></td>
                  <td className="amount"><ReportNumber result={companyCount(item.lines, { label: 'Lines' })} /></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

function AppliedScope({ view, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} (inclusive)` : 'All posting dates';
  const version = data?.version === null || data?.version === undefined ? 'unknown' : data.version;
  const covered = data?.covered_from && data?.covered_to ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'unavailable';
  return (
    <section className={`${PREFIX}-scope scopeband panel`} aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied invoice posting-date range:</strong> {dates}</p>
      <p className={`${PREFIX}-scope-basis`}>The date range applies to invoice posting date.</p>
      {data && (
        <p className={`${PREFIX}-meta`}>
          Data version {version} · Published coverage: {covered} · Selected posting dates:{' '}
          {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected'}
        </p>
      )}
      <p className={`${PREFIX}-scope-group`}>This page shows company and document currency only. Group EUR is converted by the server on the reports that have it; amounts are never converted or combined in the browser.</p>
    </section>
  );
}

function invoiceLinkFor(chosen) {
  if (!chosen) return { href: '#/report/invoiced', full: false };
  const validBasis = chosen.basis === 'DOCUMENT' || chosen.basis === 'LOCAL';
  const validOrigin = chosen.origin === 'PO' || chosen.origin === 'NON_PO';
  const slice = serializeSlice({
    company: chosen.company_code,
    basis: chosen.basis,
    currency: chosen.currency,
    origin: validOrigin ? chosen.origin : undefined,
  });
  const full = Boolean(validBasis && validOrigin && slice
    && slice.includes(`company=${chosen.company_code}`)
    && slice.includes(`basis=${chosen.basis}`)
    && slice.includes(`currency=${chosen.currency}`)
    && slice.includes(`origin=${chosen.origin}`));
  return full
    ? { href: `#/report/invoiced/rows?slice=${encodeURIComponent(slice)}`, full: true }
    : { href: '#/report/invoiced', full: false };
}

function Page({ view, routeTab = null, onRouteState }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState('');
  const [chosenKey, setChosenKey] = useState('');
  const [search, setSearch] = useState('');
  const [sortChoice, setSortChoice] = useState(() => sortValue(DEFAULT_SORT.field, DEFAULT_SORT.direction));
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [pinned, togglePinned] = usePinned('invoiced-by-company');
  const accessibleTotal = useAccessibleTotal(view.companies);

  useEffect(() => {
    const next = routeTabOf(routeTab);
    setTab(next ?? 'overview');
  }, [routeTab]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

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
  const allTotals = data && Array.isArray(data.totals) ? data.totals : [];
  const needle = search.trim().toLowerCase();
  const sort = parseSortValue(sortChoice, SORT_OPTIONS, DEFAULT_SORT);
  const filteredTotals = needle ? allTotals.filter((item) => totalMatchesSearch(item, needle)) : allTotals;
  const totals = sortRows(filteredTotals, sort, SORT_FIELD_TYPES, SORT_TIE_BREAKERS);
  const combos = combosOf(totals);
  // AUD-69: opens on company currency, as the filter says.
  const combo = combos.find((entry) => entry.key === selection)
    ?? combos.find((entry) => entry.basis === 'LOCAL') ?? combos[0] ?? null;
  const currencies = [...new Set(allTotals.map((item) => item.currency))];
  const chosen = combo ? combo.rows.find((item) => keyOf(item) === chosenKey) ?? null : null;
  const covered = data?.covered_from && data?.covered_to ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'unavailable';
  const version = data?.version === null || data?.version === undefined ? 'unknown' : data.version;
  const showEurNote = allTotals.length > 0 && (currencies.length > 1 || currencies.includes('EUR'));

  const effectiveDates = view.from && view.to
    ? `${datedText(view.from)} to ${datedText(view.to)}`
    : (data?.covered_from && data?.covered_to ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : undefined);
  const sourceFacts = {
    id: 'published invoices',
    version: data?.version,
    dateBasis: 'Invoice posting date',
    coverage: covered !== 'unavailable' ? covered : undefined,
  };
  const denied = error && (error.status === 403 || error.code === 'AccessDenied');
  const stateBlock = (
    <>
      {error?.code === 'SourceNotPublished' || error?.status === 424 ? <ReportStatePanel state="unpublished" />
        : isSignInFailure(error) ? <ReportStatePanel state="sign-in" />
        : denied ? <ReportStatePanel state="denied" />
          : error ? (
            <ReportStatePanel
              state="error"
              reason={`Invoiced by company could not be loaded: ${noStop(error.message)}.`}
              source={sourceFacts}
              onRetry={refresh}
              retryLabel="Refresh report"
            />
          ) : null}
      {!data && !error && <ReportStatePanel state="loading" skeleton="panel" />}
      {data && (
        <>
          {data.not_published?.length > 0 && (
            <p role="note" className={`${PREFIX}-hint`}>Not published for: {data.not_published.join(', ')}.</p>
          )}
          {data.readiness === 'partial' && (
            <ReportStatePanel
              state="partial"
              reason={`Partial: the data covers ${covered}, and you asked for ${view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'all posting dates'}. The totals below are for the covered dates only.`}
              source={sourceFacts}
            />
          )}
          {data.readiness === 'wrong-period' && (
            <ReportStatePanel state="empty" reason={`No data for these dates. The data covers ${covered}.`} source={sourceFacts} />
          )}
          {data.readiness === 'no-data' && (
            <ReportStatePanel state="no-activity" reason="No invoices in this selection." source={sourceFacts} />
          )}
          {allTotals.length === 0 && data.readiness !== 'wrong-period' && data.readiness !== 'no-data' && (
            <ReportStatePanel
              state="no-activity"
              reason="No invoiced totals were returned for this selection. Amounts are unknown, not zero."
              source={sourceFacts}
            />
          )}
        </>
      )}
    </>
  );

  const overview = (
    <>
      {stateBlock}
      {!data && !error && null}
      {data && combo && (
        <>
          {chosen && (() => {
            const chosenValue = companyAmount(chosen.total, {
              iso: chosen.currency, basis: chosen.basis, company: chosen.company_code,
              effectiveDates, label: `${originLabel(chosen.origin)} invoiced`,
            });
            const chosenLines = companyCount(chosen.lines, { label: 'Lines' });
            const chosenLinesText = chosenLines.ok ? chosenLines.display : chosenLines.stateWord;
            return (
              <p role="status" className={`${PREFIX}-detail`}>
                Selected bar: {chosen.company_code} · {originLabel(chosen.origin)} · {basisLabel(chosen.basis)} basis · {chosen.currency}
                {' '}— {chosenValue.ok ? chosenValue.display : chosenValue.stateWord} (exact source {chosenValue.ok ? chosenValue.sourceValue : '—'} {chosen.currency}) · {chosenLinesText} lines (as returned).{' '}
                <a href={invoiceLinkFor(chosen).href}>
                  {invoiceLinkFor(chosen).full ? 'Open these company, source and currency lines in Invoiced' : 'Open Invoiced for line detail (some filters do not carry)'}
                </a>
              </p>
            );
          })()}
          <MigrationNote entries={data.migration_entries} basis={combo.basis} currency={combo.currency} />
          <ExactTable rows={combo.rows} effectiveDates={effectiveDates}
            caption="Exact invoiced amounts and line counts by company, basis, currency and source, for the selected basis and currency" />
          {showEurNote && (
            <p role="note" className={`${PREFIX}-eur-note`}>
              Group EUR is converted by the server on the reports that have it; this page shows company and document
              currency only, and each basis and currency stays separate.
            </p>
          )}
          {needle && combo.rows.length === 0 && (
            <p role="status">No loaded summary rows match this loaded-row search.</p>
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
          <p className={`${PREFIX}-row-count`}>
            {needle
              ? `Showing ${totals.length} of ${allTotals.length} summary row(s) matching the loaded-row search.`
              : `Showing ${allTotals.length} summary row(s) from the published summary.`}
          </p>
          {totals.length > 0 && (
            <ExactTable rows={totals} effectiveDates={effectiveDates}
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

  const filterBar = data && allTotals.length > 0 ? (
    <div className={`${PREFIX}-controls`}>
      {combos.length > 0 && (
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
      )}
      <SortByControl
        idPrefix={`${PREFIX}-sort`}
        label="Sort summary rows by"
        value={sortChoice}
        onChange={setSortChoice}
        options={SORT_OPTIONS}
      />
    </div>
  ) : null;

  const figure = data && combo ? (
    <div className={`${PREFIX}-figure`}>
      <p className="eyebrow">Basis and currency</p>
      <p className={`${PREFIX}-figure-title`}>{basisLabel(combo.basis)} · {combo.currency}</p>
      <p className="muted">
        {combo.rows.length} company/source row{combo.rows.length === 1 ? '' : 's'} returned in this basis and currency.
        PO and No PO origins stay separate; no company or cross-currency total is shown.
      </p>
      <p className="muted">Company and document currency only on this page; Group EUR is converted by the server where a report has it. Currencies are never converted or combined in the browser.</p>
    </div>
  ) : null;

  const stateMap = {
    ready: 'ready', partial: 'partial', 'no-data': 'no-activity', 'wrong-period': 'outside-period',
  };
  let serviceState;
  if (error?.code === 'SourceNotPublished' || error?.status === 424) serviceState = 'unpublished';
  else if (error) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else serviceState = stateMap[data.readiness] ?? 'unknown';

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const notPublished = [...new Set(data?.not_published ?? [])];
  const reportingCompanies = totalCompanies !== null && data
    ? Math.max(0, totalCompanies - notPublished.length)
    : undefined;
  const coverageItems = [];
  if (data) {
    for (const code of notPublished) {
      coverageItems.push({ code, state: 'unpublished', stateLabel: 'Not published' });
    }
    const totalCodes = [...new Set(allTotals.map((item) => item.company_code).filter(Boolean))];
    for (const code of totalCodes) {
      coverageItems.push({
        code,
        state: data.readiness === 'partial' ? 'partial' : 'ready',
        stateLabel: data.readiness === 'partial' ? 'Partial coverage' : 'Published',
        detail: data.covered_from && data.covered_to ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'Coverage unavailable',
      });
    }
    for (const code of selectedCodes ?? []) {
      if (notPublished.includes(code) || totalCodes.includes(code)) continue;
      coverageItems.push({
        code,
        state: data.readiness === 'no-data' ? 'no-data' : 'ready',
        stateLabel: data.readiness === 'no-data' ? 'No activity' : 'Published',
        detail: data.covered_from && data.covered_to ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'Coverage unavailable',
      });
    }
  }
  const coverageInfo = data ? {
    reporting: reportingCompanies,
    total: totalCompanies ?? undefined,
    note: data.readiness === 'partial'
      ? `Partial coverage: the data covers ${covered}.`
      : `Published data covers ${covered}.`,
    items: coverageItems,
  } : undefined;

  const basisValue = combo?.basis === 'LOCAL' ? 'company' : 'document';
  function changeBasis(next) {
    const targetBasis = next === 'document' ? 'DOCUMENT' : 'LOCAL';
    const first = combos.find((entry) => entry.basis === targetBasis);
    if (!first) return;
    setSelection(first.key);
    setChosenKey('');
  }

  const periodControl = (
    <button type="button" className="btn ghost sm report-frame-period" onClick={openScopePicker}
      title={view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} inclusive` : 'All posting dates'}>
      Posting dates: {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'}
    </button>
  );

  const calculation = [
    ...calculationLines(INVOICED_BY_COMPANY_NOTES),
    ...(data ? [{
      label: 'Data version',
      text: covered !== 'unavailable'
        ? `Data version ${version}, covering ${covered}.`
        : `Data version ${version}; published coverage is unavailable.`,
    }] : []),
  ];

  const resultCount = data
    ? (allTotals.length === 0
      ? 'No summary rows loaded'
      : needle
        ? `${totals.length} of ${allTotals.length} summary rows match the loaded-row search`
        : `${allTotals.length} summary row${allTotals.length === 1 ? '' : 's'} loaded`)
    : null;

  const footNote = data ? (
    <>
      <span>Source: published invoices</span>
      <span>Data version {version}</span>
      <span>Published coverage: {covered}</span>
      <span>Read only · subject to reconciliation</span>
    </>
  ) : null;

  return (
    <div className={PREFIX}>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Invoiced by company report"
        reportTitle="Invoiced by company"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Group finance"
        backHref="#/area/group-finance"
        eyebrow="Group finance / report"
        definition={INVOICED_BY_COMPANY_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Published coverage', text: covered !== 'unavailable' ? covered : 'Unavailable until the Invoiced summary loads' },
          { label: 'Currency basis', text: 'Document and Local bases and each currency are shown separately. The basis control selects the first returned basis/currency set; amounts are never converted or combined.' },
        ]}
        availableFilters={['company_code', 'posting_date']}
        dateSemantics="posting-date"
        from={view.from ?? ''}
        to={view.to ?? ''}
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={data?.version}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodControl={periodControl}
        basis={combo ? basisValue : undefined}
        onBasisChange={combo ? changeBasis : undefined}
        currencyModes={combo ? ['DOCUMENT', 'LOCAL'] : undefined}
        question="How much was invoiced in each company?"
        explanation="Company parent rows with basis, currency and origin children from the published Invoiced summary at the same version; parent rows may repeat when a global amount sort interleaves companies. PO and No PO origins stay separate, local and document currencies never duplicate each other, and no mixed or cross-currency total is calculated. Opening the Invoiced line detail carries the slice and keeps filtering when returning."
        coverage={coverageInfo}
        scopeBar={<AppliedScope view={view} data={data} />}
        tab={tab}
        onTabChange={changeTab}
        filterBar={filterBar}
        search={{
          label: 'Search loaded rows',
          value: search,
          onChange: setSearch,
          placeholder: 'Search loaded summary rows',
          hint: 'Searches only the summary rows already loaded on this page; the service has no free-text search contract.',
        }}
        onClearFilters={(search || chosenKey) ? () => { setSearch(''); setChosenKey(''); } : undefined}
        chart={data && combo ? (
          <section className={`${PREFIX}-chart panel`} aria-label="Invoiced by company chart">
            <h2>Basis and currency totals</h2>
            <CompanyBars combo={combo} chosenKey={chosenKey} onChoose={setChosenKey} effectiveDates={effectiveDates} />
          </section>
        ) : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={data ? <span className="tag">On-screen only</span> : undefined}
        explore={[
          { key: 'fiscal-trend', label: 'Fiscal Trend', href: '#/report/fiscal-trend' },
          { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={footNote}
      />
    </div>
  );
}

export default { id: 'invoiced-by-company', title: 'Invoiced by company', order: 122, area: 'group-finance', kind: 'report', Page };
