// Reports library (`#/reports`, the Jones One "All reports" screen) and My favourites
// (`#/favourites`, entry component supplied to the shell integration owner).
//
// The library is navigation only: this screen calls no service, summarises no figure and
// carries no company scope of its own — each report button hands the page id to the shell's
// onNavigate, and the reports themselves load under the chosen scope as before.
//
// Props for ReportsLibrary: pages (the shell's registered page list), areas (AREAS from
// areas.js), upcoming (the upcoming.jsx entries), onNavigate(pageId, options) and optional
// onSearch() / pinnedIds / onTogglePin overrides. Report buttons pass
// { focusReportHeading: true } so the shell moves keyboard focus to the opened report's
// heading; coming-later entries call it with the page id only.
//
// Honest status grouping: registered pages of kind 'report' are split by the readiness of
// their registry entry. Only readiness 'ready' entries appear as available reports; 'held'
// and 'upcoming' entries are listed in their own labelled groups with the registry reason,
// never under Screen ready. A working screen is "Screen ready", not live data:
// data availability depends on the chosen scope and is shown by the report itself.
//
// The target order below is the approved seven/four/two/two/two order, independent of the
// generic registry `order` values (which predate the redesign). Every report appears once,
// under its own area, with its question, area line icon and star. Each area also keeps its
// collapsed coming-later list; operations and reporting-tool entries collect in the final
// collapsed Additional views panel. Admin entries (admin: true) are never part of the
// library.
import { useEffect, useMemo, useState } from 'react';
import { entryFor, pageReadiness, partitionReports } from './registry.js';
import { UpcomingLinks } from './upcoming.jsx';
import styles from './library-styles.js';

// One-line definitions keyed by report page id, paraphrased from the Definition/Tooltip text
// in docs/measures/*.md (and, for composite or renamed reports, the measure sheets behind
// them: po-counts, fiscal-periods, invoiced and down-payment-chains). Text only: no figure,
// amount or count from any sheet is copied here. Every registered report id must have an
// entry; an id with no entry renders its title only — never the area blurb as a silent
// substitute — so a missing definition stays a visible gap to report, not a hidden fallback.
export const REPORT_DEFINITIONS = {
  'po-overview': 'Purchase-order counts, open commitment, commitment ageing and lifecycle statuses, each shown from its own service at its own version.',
  'po-counts': 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
  received: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
  'open-commitment': 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
  committed: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
  'commitment-ageing': 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
  people: 'PR and PO documents counted separately on the published document-date basis (not a creation date), grouped by company, document kind, creator classification and document currency; business classification figures are a floor and amounts stay in the document currency.',
  invoiced: 'Supplier invoices signed and net of tax, with credit memos and linked reversals netted, by posting date; PO and non-PO origins stay separate.',
  paid: 'Supplier cash payments from cleared payment documents, with reversals on their own dates; non-cash, unclassified and down-payment amounts stay separate.',
  intercompany: 'What the companies of the group booked as bought from and sold to one another, pair by pair; not certified to SAP.',
  'invoice-timing': 'The lag in days between an unambiguous goods receipt posting date and the invoice posting date; ambiguous invoices are unscored and counted separately.',
  'payables-ageing': 'Open supplier invoice items aged by posting date into whole-day buckets, with amounts already net of cash and credits through the supplied as-of date; not certified to SAP.',
  'recoverable-money': 'Possible duplicate supplier invoices and unused supplier credits and advances, listed for Finance to check; document currency only, indicative and not certified to SAP.',
  'down-payment-summary': 'Down payment chain measures by company and currency, with the certified running total shown separately from the period measures.',
  'dpc-chain-list': 'Every published down payment chain with its period measures, and the certified running total shown separately.',
  'project-costs': 'Draft: revenue, actual cost and margin of each project by project, WBS element and cost element, not consolidated for sales and costs between group companies.',
  'supplier-classes': 'Invoiced spend split into exclusive supplier classes by basis, company and currency; credits and reversals stay signed and unknown suppliers remain unclassified.',
  'supplier-po-counts': 'Distinct ordered purchase orders counted separately for each company, supplier and currency.',
  'fiscal-trend': 'Invoiced amounts assigned to each company fiscal period by its own fiscal calendar, with currencies compared separately and missing prior periods left unknown.',
  'invoiced-by-company': 'Invoiced totals for each company from the invoiced summary, one bar set per currency with PO and No PO origins kept separate.',
  allocation: 'Selected planned purchase order line amounts split across their planned account lines once, with exact shares, assignment keys and unassigned rows kept visible.',
};

// The decision question shown beside each report in All reports and My favourites. Wording
// is the approved report question from docs/screens/v3 target (section 7 of the brief).
export const REPORT_QUESTIONS = {
  'po-overview': 'Where are orders getting stuck?',
  'po-counts': 'How many orders and lines were placed?',
  committed: 'What did we commit to buying?',
  'open-commitment': 'What value is still outstanding?',
  'commitment-ageing': 'Which commitments have been open the longest?',
  received: 'What was received and when?',
  people: 'Who is creating the orders?',
  invoiced: 'Which invoices came through without a PO?',
  'payables-ageing': 'How long have unpaid invoices been open?',
  'recoverable-money': 'Where might money be tied up in duplicate invoices, unused credits or advances?',
  'invoice-timing': 'Where are invoices taking longer to process?',
  intercompany: 'Do the companies of the group agree what they bought and sold?',
  paid: 'Which payments were released?',
  'down-payment-summary': 'How much certified work is still unpaid?',
  'dpc-chain-list': 'Which contracts explain the balance?',
  'project-costs': 'Which projects are losing margin?',
  'supplier-classes': 'Which supplier groups account for spend?',
  'supplier-po-counts': 'Which suppliers receive the most orders?',
  'invoiced-by-company': 'How much was invoiced in each company?',
  'fiscal-trend': 'How did spend change through the year?',
  allocation: 'Which account assignments receive each planned order?',
};

// Approved order inside each area (brief section 7). Unknown ids sort after known ones by
// their registry `order`, so additions are never dropped.
export const REPORT_ORDER = {
  procurement: ['po-overview', 'po-counts', 'committed', 'open-commitment', 'commitment-ageing', 'received', 'people'],
  payables: ['invoiced', 'payables-ageing', 'recoverable-money', 'invoice-timing', 'paid', 'intercompany'],
  projects: ['down-payment-summary', 'dpc-chain-list', 'project-costs'],
  suppliers: ['supplier-classes', 'supplier-po-counts'],
  'group-finance': ['invoiced-by-company', 'fiscal-trend', 'allocation'],
};

// Upcoming parent group -> library area id. Groups absent from this map (operations and
// reports, and any future non-admin group) fall into "More coming later" below.
const AREA_FOR_PARENT = {
  procurement: 'procurement',
  payables: 'payables',
  suppliers: 'suppliers',
  projects: 'projects',
  finance: 'group-finance',
};

const AREA_ICON = {
  procurement: 'orders',
  payables: 'invoice',
  projects: 'layers',
  suppliers: 'bank',
  'group-finance': 'chart',
};

// Line icons (stroke 1.75, rounded caps) from the Jones One target reference.
const ICON_PATHS = {
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6M9 16h3',
  invoice: 'M4 2h11l5 5v15H4zM14 2v6h6M8 12h8M8 16h6',
  chart: 'M4 20V9h3v11zM11 20V3h3v17zM18 20V12h3v8z',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  layers: 'm3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  folder: 'M3 5h7l3 3h8v12H3zM3 11h18',
  bank: 'M3 21h18M5 21V4h9v17m0-13h5v13M8 8h2M8 12h2M8 16h2',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  right: 'm9 6 6 6-6 6',
};

function LineIcon({ name, className = 'library-ico' }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICON_PATHS[name] ?? ICON_PATHS.folder} />
  </svg>;
}

// ---------------------------------------------------------------------------
// Favourites storage. The existing recent-list key (`jod-recent-reports`, written by the shell
// since UI-3) is read here without changing its shape or four-entry cap. Pinned report ids use
// `jod-pinned-reports`; the preview's index list in `jo.business.v3` is read once as a fallback
// so earlier preview stars survive the upgrade (verified against Jones-One-Target.html's
// PREVIEW_CATALOG_IDS order). `jod-favourites` / `jod-favourite-reports` have no history in
// this repository (git log -S finds no writer or reader before this slice), so they are not
// read: unsupported legacy keys are dropped rather than guessed at. Only registered, ready
// report ids are kept — never rows, amounts, names, tokens or other data.
// ---------------------------------------------------------------------------
export const PINNED_REPORTS_KEY = 'jod-pinned-reports';
export const RECENT_REPORTS_KEY = 'jod-recent-reports';
export const DENSITY_KEY = 'jod-density';
export const PINNED_LIMIT = 20;
export const RECENT_LIMIT = 4;
const PREVIEW_STATE_KEY = 'jo.business.v3';
// Preview catalogue order, used only when translating the preview's numeric pin indexes.
const PREVIEW_CATALOG_IDS = [
  'invoiced', 'paid', 'invoice-timing', 'payables-ageing', 'committed', 'commitment-ageing',
  'open-commitment', 'received', 'po-counts', 'po-overview', 'people', 'down-payment-summary',
  'dpc-chain-list', 'supplier-classes', 'supplier-po-counts', 'fiscal-trend', 'invoiced-by-company',
];

function browserStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return undefined;
  try {
    const raw = storage.getItem(key);
    if (typeof raw !== 'string') return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function arrayFrom(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Array.isArray(value.ids)) return value.ids;
    if (Array.isArray(value.pins)) return value.pins;
  }
  return null;
}

// Dedupe, keep known report ids and cap. Returns a fresh array.
export function normalizeReportIds(raw, validIds, limit = PINNED_LIMIT) {
  if (!Array.isArray(raw)) return [];
  const valid = validIds instanceof Set ? validIds : new Set(Array.isArray(validIds) ? validIds : []);
  if (valid.size === 0 && !Array.isArray(validIds) && !(validIds instanceof Set)) return [];
  const seen = new Set();
  const ids = [];
  for (const value of raw) {
    if (typeof value !== 'string' || seen.has(value) || !valid.has(value)) continue;
    seen.add(value);
    ids.push(value);
    if (Number.isInteger(limit) && limit > 0 && ids.length >= limit) break;
  }
  return ids;
}

export function loadPinnedIds(storage, validIds, limit = PINNED_LIMIT) {
  if (!storage) return [];
  const primaryList = arrayFrom(readJson(storage, PINNED_REPORTS_KEY));
  if (primaryList) return normalizeReportIds(primaryList, validIds, limit);
  const preview = readJson(storage, PREVIEW_STATE_KEY);
  const previewPins = preview && typeof preview === 'object' && Array.isArray(preview.pins) ? preview.pins : null;
  if (previewPins) {
    const ids = previewPins.map((value) => (Number.isInteger(value) ? PREVIEW_CATALOG_IDS[value] : value));
    return normalizeReportIds(ids, validIds, limit);
  }
  return [];
}

export function savePinnedIds(storage, ids) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const clean = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id === 'string' && !clean.includes(id)) clean.push(id);
      if (clean.length >= PINNED_LIMIT) break;
    }
    storage.setItem(PINNED_REPORTS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function togglePinnedId(ids, id, limit = PINNED_LIMIT) {
  if (typeof id !== 'string' || id === '') return Array.isArray(ids) ? [...ids] : [];
  const current = Array.isArray(ids) ? ids.filter((value) => typeof value === 'string') : [];
  if (current.includes(id)) return current.filter((value) => value !== id);
  const next = [...current, id];
  return limit > 0 && next.length > limit ? next.slice(next.length - limit) : next;
}

export function loadRecentIds(storage, validIds, limit = RECENT_LIMIT) {
  if (!storage) return [];
  const list = arrayFrom(readJson(storage, RECENT_REPORTS_KEY));
  if (list) return normalizeReportIds(list, validIds, limit);
  const preview = readJson(storage, PREVIEW_STATE_KEY);
  const previewRecent = preview && typeof preview === 'object' && Array.isArray(preview.recent) ? preview.recent : null;
  if (previewRecent) {
    const ids = previewRecent.map((value) => (Number.isInteger(value) ? PREVIEW_CATALOG_IDS[value] : value));
    return normalizeReportIds(ids, validIds, limit);
  }
  return [];
}

export function saveRecentIds(storage, ids) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const clean = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string' || id === '' || clean.includes(id)) continue;
      clean.push(id);
      if (clean.length >= RECENT_LIMIT) break;
    }
    storage.setItem(RECENT_REPORTS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

// Only registered, ready report pages are valid favourite/recent destinations. Held or
// upcoming pages, admin entries and unknown ids never render as accessible links or stars.
function availableReportPages(pages) {
  return (Array.isArray(pages) ? pages : [])
    .filter((page) => page && page.kind === 'report' && pageReadiness(page) === 'ready');
}

function pageIdsOf(pages) {
  return availableReportPages(pages).map((page) => page.id);
}

const pinnedListeners = new Set();
function notifyPinnedChange() {
  for (const listener of [...pinnedListeners]) {
    try { listener(); } catch { /* a listener failure never breaks the star */ }
  }
}
function subscribePinned(listener) {
  pinnedListeners.add(listener);
  return () => pinnedListeners.delete(listener);
}

// Exported so other owned surfaces (Settings' pinned card) stay in step with the stars.
export function subscribePinnedReports(listener) {
  return subscribePinned(listener);
}

export function notifyPinnedReportsChanged() {
  notifyPinnedChange();
}

function sameIds(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

// Load pins for the valid ids and clean stored data: stale/unavailable ids are removed and
// verified preview pins are migrated into jod-pinned-reports. Only ids are ever stored.
function syncPinnedStorage(storage, validIds, limit = PINNED_LIMIT) {
  if (!storage) return [];
  const raw = arrayFrom(readJson(storage, PINNED_REPORTS_KEY));
  const normalized = loadPinnedIds(storage, validIds, limit);
  if (raw) {
    if (!sameIds(raw, normalized)) savePinnedIds(storage, normalized);
  } else if (normalized.length) {
    savePinnedIds(storage, normalized);
  }
  return normalized;
}

// Shared state for a screen showing the star beside reports. Props can override storage for
// the shell integration owner; otherwise the public helpers above are used. Toggling updates
// storage and all mounted star/favourites consumers immediately via the module listener and
// cross-tab storage events.
function usePinnedReports(pages, pinnedIdsProp, onTogglePinProp) {
  const validIds = useMemo(() => pageIdsOf(pages), [pages]);
  const key = validIds.join('|');
  const [storedPinned, setStoredPinned] = useState(() => syncPinnedStorage(browserStorage(), validIds));
  useEffect(() => {
    const sync = () => {
      const next = syncPinnedStorage(browserStorage(), validIds, PINNED_LIMIT);
      setStoredPinned((previous) => (sameIds(previous, next) ? previous : next));
    };
    sync();
    const unsubscribe = subscribePinned(sync);
    const onStorage = (event) => {
      if (event.key === null || event.key === PINNED_REPORTS_KEY || event.key === PREVIEW_STATE_KEY) sync();
    };
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    };
    // eslint-disable-next-line no-undef -- key captures validIds
  }, [key]);
  const controlled = Array.isArray(pinnedIdsProp);
  const pinnedIds = controlled
    ? normalizeReportIds(pinnedIdsProp, validIds, PINNED_LIMIT)
    : storedPinned;
  const togglePin = (id) => {
    if (typeof onTogglePinProp === 'function') onTogglePinProp(id);
    if (controlled) return;
    const next = togglePinnedId(normalizeReportIds(storedPinned, validIds, PINNED_LIMIT), id);
    setStoredPinned(next);
    savePinnedIds(browserStorage(), next);
    notifyPinnedChange();
  };
  return { pinnedIds, togglePin };
}

// Load recent ids and clean stored data (invalid, duplicate, unavailable entries removed).
function syncRecentStorage(storage, validIds, limit = RECENT_LIMIT) {
  if (!storage) return [];
  const raw = arrayFrom(readJson(storage, RECENT_REPORTS_KEY));
  const normalized = loadRecentIds(storage, validIds, limit);
  if (raw) {
    if (!sameIds(raw, normalized)) saveRecentIds(storage, normalized);
  } else if (normalized.length) {
    saveRecentIds(storage, normalized);
  }
  return normalized;
}

function useRecentReports(pages) {
  const validIds = useMemo(() => pageIdsOf(pages), [pages]);
  const key = validIds.join('|');
  const [recentIds, setRecentIds] = useState(() => syncRecentStorage(browserStorage(), validIds));
  useEffect(() => {
    const sync = () => setRecentIds(syncRecentStorage(browserStorage(), validIds));
    sync();
    const onStorage = (event) => {
      if (event.key === null || event.key === RECENT_REPORTS_KEY || event.key === PREVIEW_STATE_KEY) sync();
    };
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
    return () => {
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    };
    // eslint-disable-next-line no-undef -- key captures validIds
  }, [key]);
  return recentIds;
}

function readStoredDensity() {
  try {
    const value = typeof window !== 'undefined' && window.localStorage
      ? window.localStorage.getItem(DENSITY_KEY) : null;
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
      if (event.key === null || event.key === DENSITY_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return prop === 'compact' || prop === 'relaxed' ? prop : stored;
}

function PinButton({ id, title, pinned, onTogglePin, describedBy }) {
  // The accessible name stays "Pin report"/"Unpin report" with the report title as its
  // description so a report name lookup never matches a star button by substring.
  return <button type="button" className={`library-star${pinned ? ' starred' : ''}`}
    aria-pressed={pinned}
    aria-label={pinned ? 'Unpin report' : 'Pin report'}
    aria-describedby={describedBy}
    title={`${pinned ? 'Unpin' : 'Pin'} ${title}`}
    onClick={(event) => { event.stopPropagation(); onTogglePin?.(id); }}>
    <LineIcon name="star" />
  </button>;
}

// ---------------------------------------------------------------------------
// Library pieces
// ---------------------------------------------------------------------------
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

function compareForArea(areaId, areaReportIds, a, b) {
  const order = Array.isArray(areaReportIds) && areaReportIds.length
    ? areaReportIds : REPORT_ORDER[areaId];
  const aIndex = order ? order.indexOf(a.id) : -1;
  const bIndex = order ? order.indexOf(b.id) : -1;
  const aRank = aIndex === -1 ? 1000 + (a.order ?? 0) : aIndex;
  const bRank = bIndex === -1 ? 1000 + (b.order ?? 0) : bIndex;
  return aRank - bRank
    || String(a.title ?? '').localeCompare(String(b.title ?? ''))
    || String(a.id ?? '').localeCompare(String(b.id ?? ''));
}

function ComingLaterList({ entries, onNavigate }) {
  if (!entries.length) return null;
  return (
    <details className="library-coming-later">
      <summary>Coming later</summary>
      <UpcomingLinks entries={entries} onNavigate={onNavigate} />
    </details>
  );
}

function StatusReportList({ id, heading, statusKey, pages, onNavigate }) {
  if (!pages.length) return null;
  return (
    <section className="library-status-group" aria-labelledby={id}>
      <h3 className="library-status-heading" id={id}>{heading}</h3>
      <ul className="library-status-list">
        {pages.map((page) => {
          const entry = entryFor(page.id);
          const definition = REPORT_DEFINITIONS[page.id];
          const question = REPORT_QUESTIONS[page.id];
          const tag = statusKey === 'held' ? 'Held' : 'Upcoming';
          const titleId = `library-status-title-${statusKey}-${page.id}`;
          // Held/upcoming destinations are not pinnable: no star or favourite link exposes
          // a report that is not available.
          return (
            <li key={page.id} className="library-status-row">
              <button type="button" className={`library-status-report library-status-report-${statusKey}`}
                onClick={() => onNavigate?.(page.id, { focusReportHeading: true })}>
                <span className="library-glyph" aria-hidden="true"><LineIcon name={AREA_ICON[page.area] ?? 'folder'} /></span>
                <span className="library-status-copy">
                  <strong id={titleId}>{page.title}</strong>
                  {question && <small className="library-report-question">{question}</small>}
                  <span className={`library-status-tag${statusKey === 'held' ? ' library-status-tag-held' : ''}`}>{tag}</span>
                  {definition && <small className="library-report-definition">{definition}</small>}
                  {entry?.reason && <small className="library-report-definition">{entry.reason}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function openSearch(handler) {
  if (typeof handler === 'function') { handler(); return; }
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  } catch {
    // KeyboardEvent unavailable: the shell's Search button remains the fallback.
  }
}

export function ReportsLibrary({
  pages = [], areas = [], upcoming = [], onNavigate, onSearch, pinnedIds: pinnedProp, onTogglePin,
  density: densityProp,
}) {
  const density = useDensityPreference(densityProp);
  const orderedAreas = [...areas].sort(byOrder);
  const reportPages = (Array.isArray(pages) ? pages : []).filter((page) => page?.kind === 'report');
  const { available, held, upcoming: upcomingRegistered } = partitionReports(reportPages);
  const publicUpcoming = (Array.isArray(upcoming) ? upcoming : []).filter((entry) => entry && !entry.admin);
  const moreComingLater = publicUpcoming.filter((entry) => !AREA_FOR_PARENT[entry.parent]);
  const { pinnedIds, togglePin } = usePinnedReports(pages, pinnedProp, onTogglePin);

  // Rendered report ids, shared across areas and status groups: a page registered under two
  // areas (or listed twice) still appears exactly once, under the first area in area order.
  const rendered = new Set();
  const takeForArea = (list, area) => list
    .filter((page) => page.area === area.id && !rendered.has(page.id))
    .sort((a, b) => compareForArea(area.id, area.reportIds, a, b))
    .map((page) => {
      rendered.add(page.id);
      return page;
    });

  const areaReportCount = (areaId) => new Set(
    reportPages.filter((page) => page.area === areaId).map((page) => page.id),
  ).size;

  return (
    <section className={`page-panel panel library${density === 'compact' ? ' library-dense' : ''}`}
      aria-label="Reports library" data-density={density}>
      <style>{styles}</style>
      <div className="library-head">
        <div>
          <p className="eyebrow">Report library</p>
          <h1>Reports</h1>
          <p className="muted library-intro">Reports available in each area. Whether data is available for your selection is shown in the report. Held and upcoming routes are listed separately and are never counted as available.</p>
        </div>
        <button type="button" className="library-find" onClick={() => openSearch(onSearch)}>
          <LineIcon name="search" />
          <span>Find a report</span>
        </button>
      </div>

      <div className="library-tiles" role="group" aria-label="Business areas">
        {orderedAreas.map((area) => {
          const count = areaReportCount(area.id);
          return (
            <button type="button" key={area.id}
              className={`panel library-tile library-tile-${area.id}`}
              onClick={() => onNavigate?.(area.id)}>
              <span className="library-tile-icon" aria-hidden="true"><LineIcon name={AREA_ICON[area.id] ?? 'folder'} /></span>
              <strong>{area.name}</strong>
              <small>{area.blurb}</small>
              <span className="library-tile-count">{count} report{count === 1 ? '' : 's'} <LineIcon name="right" className="library-ico library-ico-small" /></span>
            </button>
          );
        })}
      </div>

      <div className="library-areas">
        {orderedAreas.map((area) => {
          const reports = takeForArea(available, area);
          const heldReports = takeForArea(held, area);
          const upcomingReports = takeForArea(upcomingRegistered, area);
          const comingLater = publicUpcoming.filter((entry) => AREA_FOR_PARENT[entry.parent] === area.id);
          const iconName = AREA_ICON[area.id] ?? 'folder';
          return (
            <article className="panel library-area-card" key={area.id} aria-labelledby={`library-area-${area.id}`}>
              <header className="library-area-heading">
                <span className="library-area-icon" aria-hidden="true"><LineIcon name={iconName} /></span>
                <div className="library-area-title">
                  <h2 id={`library-area-${area.id}`}>{area.name}</h2>
                  <p className="muted library-area-blurb">{area.blurb}</p>
                </div>
                <span className="library-area-count">{reports.length} report{reports.length === 1 ? '' : 's'}</span>
              </header>
              <h3 className="library-status-heading" id={`library-available-${area.id}`}>Screen ready</h3>
              {reports.length ? (
                <ul className="library-report-list" aria-labelledby={`library-available-${area.id}`}>
                  {reports.map((page) => {
                    const definition = REPORT_DEFINITIONS[page.id];
                    const question = REPORT_QUESTIONS[page.id];
                    const titleId = `library-title-${area.id}-${page.id}`;
                    return (
                      <li key={page.id} className="library-report-row">
                        {/* No aria-label: the accessible name is the visible title + question/definition, as axe label-content-name-mismatch requires (UI-20D fix). */}
                        <div className="library-reports">
                          <button type="button" className="library-report"
                            onClick={() => onNavigate?.(page.id, { focusReportHeading: true })}>
                            <span className="library-glyph" aria-hidden="true"><LineIcon name={iconName} /></span>
                            <span className="library-report-copy">
                              <strong id={titleId}>{page.title}</strong>
                              {question && <small className="library-report-question">{question}</small>}
                              {definition && <small className="library-report-definition">{definition}</small>}
                            </span>
                          </button>
                        </div>
                        <PinButton id={page.id} title={page.title} pinned={pinnedIds.includes(page.id)}
                          onTogglePin={togglePin} describedBy={titleId} />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted library-empty">No reports available in this area yet.</p>
              )}
              <StatusReportList id={`library-held-${area.id}`} heading="Held" statusKey="held"
                pages={heldReports} onNavigate={onNavigate} />
              <StatusReportList id={`library-upcoming-${area.id}`} heading="Upcoming" statusKey="upcoming"
                pages={upcomingReports} onNavigate={onNavigate} />
              <ComingLaterList entries={comingLater} onNavigate={onNavigate} />
            </article>
          );
        })}
      </div>

      {moreComingLater.length > 0 && (
        <section className="panel library-more" aria-label="Additional views">
          <div className="library-more-head">
            <h2>Additional views</h2>
            <p className="muted">Operations and reporting tools that are listed here until their data and views are published.</p>
          </div>
          <details className="library-coming-later">
            <summary>More coming later</summary>
            <div className="library-more-groups">
              {['operations', 'reports'].map((parent) => {
                const entries = moreComingLater.filter((entry) => entry.parent === parent);
                if (!entries.length) return null;
                return (
                  <div className="library-more-group" key={parent}>
                    <p className="library-more-group-title">{parent === 'operations' ? 'Operations' : 'Reporting tools'}</p>
                    <UpcomingLinks entries={entries} onNavigate={onNavigate} />
                  </div>
                );
              })}
              {moreComingLater.some((entry) => !['operations', 'reports'].includes(entry.parent)) && (
                <div className="library-more-group">
                  <p className="library-more-group-title">Other</p>
                  <UpcomingLinks
                    entries={moreComingLater.filter((entry) => !['operations', 'reports'].includes(entry.parent))}
                    onNavigate={onNavigate} />
                </div>
              )}
            </div>
          </details>
        </section>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// My favourites (`#/favourites`, entry component for the shell integration owner)
// Props: pages (registered page list), onNavigate(pageId, options), optional onFindReports,
// optional controlled pinnedIds / onTogglePin, and optional density ('relaxed' | 'compact';
// defaults to the saved jod-density preference). Pinned and recent ids are read from
// jod-pinned-reports / jod-recent-reports, filtered to registered ready reports, deduped and
// capped; only ids are stored. Star/unstar updates every mounted consumer immediately.
// ---------------------------------------------------------------------------
function QuickReportRow({ page, pinned, onTogglePin, onOpen, idPrefix }) {
  const question = REPORT_QUESTIONS[page.id];
  const iconName = AREA_ICON[page.area] ?? 'folder';
  const titleId = `${idPrefix}-title-${page.id}`;
  return (
    <div className="library-quick-row">
      <button type="button" className="library-quick" onClick={() => onOpen(page.id)}>
        <span className="library-glyph" aria-hidden="true"><LineIcon name={iconName} /></span>
        <span className="library-quick-copy">
          <strong id={titleId}>{page.title}</strong>
          {question && <small>{question}</small>}
        </span>
      </button>
      <PinButton id={page.id} title={page.title} pinned={pinned} onTogglePin={onTogglePin}
        describedBy={titleId} />
    </div>
  );
}

export function FavouritesPage({
  pages = [], onNavigate, onFindReports, pinnedIds: pinnedProp, onTogglePin, density: densityProp,
}) {
  const density = useDensityPreference(densityProp);
  const reportPages = availableReportPages(pages);
  const pagesById = new Map(reportPages.map((page) => [page.id, page]));
  const { pinnedIds, togglePin } = usePinnedReports(pages, pinnedProp, onTogglePin);
  const recentIds = useRecentReports(pages);
  const pinnedPages = pinnedIds.map((id) => pagesById.get(id)).filter(Boolean);
  const recentPages = recentIds.map((id) => pagesById.get(id)).filter(Boolean);

  const findReports = () => {
    if (typeof onFindReports === 'function') { onFindReports(); return; }
    if (typeof onNavigate === 'function') { onNavigate('reports'); return; }
    if (typeof window !== 'undefined') window.location.hash = '#/reports';
  };
  const openReport = (id) => {
    if (!pagesById.has(id)) return;
    if (typeof onNavigate === 'function') { onNavigate(id, { focusReportHeading: true }); return; }
    if (typeof window !== 'undefined') window.location.hash = `#/report/${encodeURIComponent(id)}`;
  };

  return (
    <section className={`page-panel panel library favourites${density === 'compact' ? ' library-dense' : ''}`}
      aria-label="My favourites" data-density={density}>
      <style>{styles}</style>
      <div className="favourites-head">
        <div>
          <p className="eyebrow">Workspace</p>
          <h1>My favourites</h1>
          <p className="muted">Pin the reports you use most, then pick them up with your recently viewed reports.</p>
        </div>
        <button type="button" className="library-find favourites-find" onClick={findReports}>
          <LineIcon name="search" />
          <span>Find reports</span>
        </button>
      </div>

      <div className="favourites-grid">
        <section className="panel favourites-panel" aria-labelledby="favourites-pinned-heading">
          <h2 id="favourites-pinned-heading">Pinned reports</h2>
          <p className="muted favourites-sub">Use the star on any report to add it here.</p>
          {pinnedPages.length ? pinnedPages.map((page) => (
            <QuickReportRow key={page.id} page={page} pinned onTogglePin={togglePin} onOpen={openReport}
              idPrefix="favourites-pinned" />
          )) : (
            <button type="button" className="library-empty-link" onClick={findReports}>
              <span className="library-glyph" aria-hidden="true"><LineIcon name="star" /></span>
              <span><strong>Browse all reports</strong><small>Choose from five business areas</small></span>
            </button>
          )}
        </section>

        <section className="panel favourites-panel" aria-labelledby="favourites-recent-heading">
          <h2 id="favourites-recent-heading">Recently viewed</h2>
          {recentPages.length ? recentPages.map((page) => (
            <QuickReportRow key={page.id} page={page} pinned={pinnedIds.includes(page.id)}
              onTogglePin={togglePin} onOpen={openReport} idPrefix="favourites-recent" />
          )) : (
            <p className="muted favourites-empty">Reports appear here after you open them.</p>
          )}
        </section>
      </div>
    </section>
  );
}

export default ReportsLibrary;
