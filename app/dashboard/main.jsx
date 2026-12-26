// The shared shell discovers registered pages and keeps the user's selected scope on each page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DataDates } from './data-dates.jsx';
import { json } from './api.js';
import { readMyCompanies } from './my-companies.js';
import { installFetchGuard, subscribeAuthRequired } from './request-guard.js';
import {
  clearStoredScope, inspectStoredScope, scopeAccessError, validateStoredScope, writeStoredScope,
} from './scope-storage.js';
import { AREAS, areaById, REPORT_QUESTIONS as AREA_REPORT_QUESTIONS } from './areas.js';
import * as LibraryModule from './library.jsx';
import { CompareCompaniesPage } from './compare-companies.jsx';
import {
  applyPreferencesToDocument, normalizeNumberPreferences, preferenceFromStorageEvent,
  readPreferences, subscribeNumberPreferences, writePreference,
} from './preferences.js';
import { setSavedNumberFormat } from './number-format.js';
import {
  acceptNumberPreferencesNotification, numberPreferencesFromStorageEventForScope,
  readShellNumberPreferences, scopeFromAccessPayload, shellScopeKey,
} from './shell-preferences.js';
import { loadPinnedIds, savePinnedIds, togglePinnedId } from './favourites.js';
import {
  addressWithEur, eurInAddress, markEntry, readEurChoiceState, seenEntry, supportsEur, writeEurChoice,
} from './eur-choice.js';
import { ADMIN_ROUTE_ALIASES, buildHash, hashForArea, parseHash } from './router.js';
import { AreaPage } from './area-page.jsx';
import { HomePage } from './home.jsx';
import { HomeNextPage } from './home-next/index.jsx';
import { NeedsYouPage, fetchNeedsYou } from './needs.jsx';
import { CompanyPicker, FilterBar, nextScopeView, scopeDraftFromView } from './scope.jsx';
import { canonicalCompanyCodes } from './contracts.js';
import { entryFor, pageReadiness, readinessStatus } from './registry.js';
import { SettingsPage } from './settings.jsx';
import { upcoming, UpcomingPage } from './upcoming.jsx';
import AdminHub, { adminPageAllowed } from './admin.jsx';
import { titleLineFor } from './report-notes.js';
import { ReportTitleLineContext } from './report-frame.jsx';
import {
  BrandMark, BridgeArtwork, Icon, Modal, NavPair, areaIcon, areaLabel,
} from './ui.jsx';
import { initialsFrom } from './initials.js';
import { signInAgain } from './sign-in.js';
import { identityFrom } from './identity.js';
import { datedText } from './date-format.js';
import { isPublished, useReportUnpublished } from './data-origin.js';
import { subscribeExportFailures } from './export-watch.js';

const ReportsLibrary = LibraryModule.ReportsLibrary ?? LibraryModule.default;
// FavouritesPage lands with the reports library workstream (PR #333); this
// namespace seam picks it up as soon as that export is present without
// duplicating the component or breaking this build.
const favouritesExportName = 'FavouritesPage';
const FavouritesPage = typeof LibraryModule[favouritesExportName] === 'function'
  ? LibraryModule[favouritesExportName] : null;

function browserStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function browserSessionStorage() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

// Snapshot reports with as-of semantics show their returned as-of date beside
// the title. The shell does not fetch report data itself, so it reads the
// date the report already rendered in its own coverage/applied-scope output
// (invoice-timing load time; commitment-ageing Coverage business_date) and
// never invents a date when the service has not returned one. A load time is
// named as one, not as an as-of date (AUD-52).
function readAsOfLabel(pageId, root) {
  if (!root) return null;
  const unique = (values) => [...new Set(values.filter(Boolean))];
  if (pageId === 'invoice-timing') {
    const dates = unique([...root.querySelectorAll('[data-loaded-at]')].map((node) => node.getAttribute('data-loaded-at')));
    if (dates.length === 0) return null;
    return dates.length === 1 ? `Data loaded ${dates[0]}` : 'Data load time per company';
  }
  if (pageId === 'commitment-ageing') {
    for (const table of root.querySelectorAll('table')) {
      const headers = [...table.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').trim().toLowerCase());
      const index = headers.findIndex((text) => text.includes('business date'));
      if (index < 0) continue;
      const dates = unique([...table.querySelectorAll('tbody tr')]
        .map((row) => row.children?.[index]?.textContent?.trim()));
      if (dates.length === 0) return null;
      return dates.length === 1 ? `As of ${dates[0]}` : 'As of date per company';
    }
    return null;
  }
  const explicit = root.querySelector('[data-as-of]');
  const value = explicit?.getAttribute('data-as-of') ?? explicit?.textContent?.trim();
  return value ? `As of ${value}` : null;
}

function useReportAsOf(pageId, resetKey) {
  const ref = useRef(null);
  const [asOf, setAsOf] = useState(null);
  useEffect(() => {
    setAsOf(null);
    if (!pageId) return undefined;
    const node = ref.current;
    if (!node) return undefined;
    let alive = true;
    const read = () => {
      if (!alive) return;
      const next = readAsOfLabel(pageId, node);
      setAsOf((previous) => (previous === next ? previous : next));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(node, { subtree: true, childList: true, characterData: true });
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [pageId, resetKey]);
  return [ref, asOf];
}

// Jones One workspace navigation. Every destination is wired to a route.
const WORKSPACE_NAV = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'compare', label: 'Compare companies', icon: 'chart' },
  { id: 'needs', label: 'Action centre', icon: 'alert' },
  { id: 'favourites', label: 'My favourites', icon: 'star' },
];

// Destinations reachable from the palette and breadcrumb fallback.
const NAV = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'compare', label: 'Compare companies', icon: 'chart' },
  { id: 'needs', label: 'Action centre', icon: 'alert' },
  { id: 'favourites', label: 'My favourites', icon: 'star' },
  { id: 'reports', label: 'Reports', icon: 'folder' },
  { id: 'downloads', label: 'Downloads', icon: 'export' },
  { id: 'information', label: 'Information', icon: 'info' },
  { id: 'settings', label: 'Settings', icon: 'tune' },
];

const DRAWER_QUERY = '(max-width: 825px)';

const adminUpcoming = upcoming.filter((entry) => entry.admin);
const orderedAreas = [...AREAS].sort((a, b) => a.order - b.order);
// upcoming.jsx groups its entries by a legacy parent name. A parent naming
// an area maps to that area; 'finance' maps to Group finance. Anything else
// (operations, reports, administration) has no area page and stays in the
// Reports library and palette only.
const upcomingAreaFor = (entry) => {
  if (entry.parent === 'finance') return 'group-finance';
  return areaById.has(entry.parent) ? entry.parent : null;
};
const RECENT_KEY = 'jod-recent-reports';
const TREE_KEY = 'jod-report-tree';

// Search uses the library's visible wording first so the palette and the
// Reports library describe each report with the same title, question and
// definition. The areas.js questions are only a fallback.
const SEARCH_QUESTIONS = LibraryModule.REPORT_QUESTIONS ?? AREA_REPORT_QUESTIONS;
const SEARCH_DEFINITIONS = LibraryModule.REPORT_DEFINITIONS ?? {};

// Safe navigation synonyms only (no data): lets page ids and everyday names
// find the existing destinations.
const NAV_KEYWORDS = {
  home: ['home', 'overview', 'dashboard'],
  compare: ['companies', 'compare'],
  needs: ['needs', 'needs you', 'attention', 'action centre'],
  favourites: ['favourites', 'pinned', 'recent'],
  reports: ['reports', 'library', 'report library'],
  downloads: ['downloads', 'export', 'exports'],
  information: ['information', 'help', 'definitions', 'measures'],
  settings: ['settings', 'preferences', 'appearance'],
  admin: ['administration', 'admin'],
};

function normalizeSearchText(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function paletteEntry(key, label, detail, keywords, action) {
  const fields = [label, detail, ...(Array.isArray(keywords) ? keywords : [])]
    .map(normalizeSearchText)
    .filter(Boolean);
  return { key, label, detail, action, fields, searchText: fields.join(' ') };
}

// Exact and prefix matches rank above substring matches, with shorter fields
// first for the same match kind; canonical order breaks every tie.
function paletteMatchScore(item, query) {
  if (!query) return 0;
  let best = Number.POSITIVE_INFINITY;
  for (const field of item.fields) {
    if (field === query) return 0;
    if (field.startsWith(query)) best = Math.min(best, 1 + field.length / 100000);
    else {
      const at = field.indexOf(query);
      if (at >= 0) best = Math.min(best, 2 + at / 100000 + field.length / 1000000);
    }
  }
  return best;
}

// Approved rail/library order comes from each area's reportIds. Unknown ids
// sort after known ones by their registry order so new pages are never lost.
function compareAreaReports(area, a, b) {
  const order = Array.isArray(area?.reportIds) ? area.reportIds : [];
  const aIndex = order.indexOf(a.id);
  const bIndex = order.indexOf(b.id);
  const aRank = aIndex === -1 ? 1000 + (a.order ?? 0) : aIndex;
  const bRank = bIndex === -1 ? 1000 + (b.order ?? 0) : bIndex;
  return aRank - bRank
    || String(a.title ?? '').localeCompare(String(b.title ?? ''))
    || String(a.id ?? '').localeCompare(String(b.id ?? ''));
}

// Only registered, ready report pages the signed-in roles may open are
// searchable. Held/upcoming routes, admin entries and unknown ids never are.
function reportAllowedForRoles(page, roles) {
  if (!page || page.kind !== 'report') return false;
  const entry = entryFor(page.id);
  if (!entry || entry.kind !== 'report' || pageReadiness(page) !== 'ready') return false;
  if (!Array.isArray(roles)) return false;
  if (!Array.isArray(entry.roles) || entry.roles.length === 0) return true;
  return entry.roles.some((role) => roles.includes(role));
}

// Rail status dots: distinct shape and colour per readiness, paired with the legend text
// and each dot's accessible name. A working screen is "Screen ready" (a filled
// circle), Held a filled square and Upcoming a hollow dashed ring, so the states differ
// without relying on colour alone. Data availability for the selected scope is not
// known here; each report states it, so the rail never invents a live data state.
const REPORT_STATUS_STYLES = `
.report-row { position: relative; display: grid; min-width: 0; }
.report-row > .report-link { width: 100%; padding-right: 24px; }
.report-row > .availability-dot { position: absolute; top: 50%; right: 7px; transform: translateY(-50%); pointer-events: none; }
.availability-dot.dot-available { box-sizing: border-box; width: 8px; height: 8px; flex: 0 0 8px; border: 0; border-radius: 50%; background: #80b9fb; }
.availability-dot.dot-unpublished { box-sizing: border-box; width: 8px; height: 8px; flex: 0 0 8px; border: 1.5px solid #80b9fb; border-radius: 50%; background: transparent; }
.availability-dot.dot-held { box-sizing: border-box; width: 8px; height: 8px; flex: 0 0 8px; border: 0; border-radius: 2px; background: #ffd790; }
.availability-dot.dot-upcoming { box-sizing: border-box; width: 8px; height: 8px; flex: 0 0 8px; border: 1.5px dashed #c5d4e9; border-radius: 50%; background: transparent; }
.availability-legend { display: flex; flex-wrap: wrap; gap: 4px 9px; margin: 0 5px 8px; color: var(--nav-muted); font-size: 12px; line-height: 1.35; }
.availability-legend-item { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.availability-legend-note { flex-basis: 100%; }
`;

// Shell-level notices: expired session (confirmed auth failures only) and a
// saved scope that could not be restored. Both are inline so the shared
// stylesheet stays untouched.
const REQUEST_NOTICE_STYLES = `
.session-expired-banner, .scope-restore-notice, .export-failed-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 0 10px; padding: 10px 12px; border: 1px solid var(--line, var(--border)); border-radius: 8px; background: var(--panel2, var(--panel)); color: var(--text, inherit); font-size: 12px; line-height: 1.5; }
.session-expired-banner { border-color: color-mix(in srgb, var(--bad, #b42318) 45%, var(--line, var(--border))); }
.session-expired-banner p { margin: 0; display: flex; flex-direction: column; flex: 1 1 220px; }
.session-expired-banner p span { color: var(--muted, inherit); }
.export-failed-banner { border-color: color-mix(in srgb, var(--bad, #b42318) 45%, var(--line, var(--border))); }
.export-failed-banner p { margin: 0; flex: 1 1 220px; }
.scope-restore-notice { border-color: color-mix(in srgb, var(--warning, #b35210) 45%, var(--line, var(--border))); }
.scope-restore-notice span { flex: 1 1 220px; }
/* AUD-73: Home holds the room its lists and charts will need. */
.jo-cf .cf-short .cf-state-loading { min-height: calc(var(--cf-wait-rows, 8) * 84px + 100px); align-content: start; }
/* AUD-73: a company name wraps between words and a row has its full height before its figures arrive. */
@container (min-width: 851px) {
  .jo-cf .cf-short .cf-toggle .cf-name { overflow-wrap: break-word; min-width: 7em; }
  /* Coverage is the last column and stays in view: the headings and its label take a second line instead. */
  .jo-cf .cf-short .cf-company-table :is(th, td) { padding-inline: 10px; }
  .jo-cf .cf-short .cf-company-table th, .jo-cf .cf-short .cf-company-table th * { white-space: normal; }
  .jo-cf .cf-short .cf-co td:last-child > * { white-space: normal; min-width: 7.5em; }
  .jo-cf .cf-short .cf-co td { height: 84px; }
}
.jo-activity-wait { min-height: 224px; }
.jo-finance-home .jo-company-table tbody td { height: 84px; }
.jo-finance-home .jo-moneycard { min-height: 148px; align-content: start; }
.short-list-more { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; font-size: 13px; }
.short-list-button { min-height: 36px; padding: 6px 12px; border: 1px solid var(--line, var(--border)); border-radius: 9px; background: var(--panel2, var(--panel)); color: var(--text, inherit); font: inherit; cursor: pointer; }
`;

function ReportStatusDot({ page }) {
  const readiness = pageReadiness(page);
  const status = readinessStatus(readiness);
  // AUD-72: a screen with no published data does not carry the mark of one that has it.
  const unpublished = useReportUnpublished(page.id) && readiness === 'ready';
  return (
    <span
      className={`availability-dot dot-${unpublished ? 'unpublished' : status.key}`}
      role="img"
      aria-label={`${unpublished ? 'Not published yet' : status.label}: ${page.title}`}
      data-readiness={readiness}
    />
  );
}

function AvailabilityLegend() {
  return (
    <div className="availability-legend" role="group" aria-label="Report status legend">
      {['ready', 'held', 'upcoming'].map((readiness) => {
        const status = readinessStatus(readiness);
        return (
          <span className="availability-legend-item" key={status.key}>
            <span className={`availability-dot dot-${status.key}`} aria-hidden="true" />
            <span>{readiness === 'ready' ? status.label : `${status.label} report`}</span>
          </span>
        );
      })}
      <span className="availability-legend-item">
        <span className="availability-dot dot-unpublished" aria-hidden="true" />
        <span>Not published yet</span>
      </span>
      <span className="availability-legend-note">Data status is shown in the report.</span>
    </div>
  );
}

// Old admin links such as #/admin/settings-admin resolve to the canonical page;
// the address is rewritten without adding a history entry.
function canonicalAdminHash(route) {
  if (route.name !== 'admin' || !route.id) return null;
  const raw = window.location.hash;
  if (!raw.startsWith('#/admin/')) return null;
  const rawId = raw.slice('#/admin/'.length).split('?')[0];
  return Object.hasOwn(ADMIN_ROUTE_ALIASES, rawId) ? buildHash(route) : null;
}

function loadExpandedAreas() {
  try {
    const parsed = JSON.parse(localStorage.getItem(TREE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return new Set();
    // The rail shows one open group at a time; a legacy or tampered list of
    // several ids resolves to its first valid area.
    for (const id of parsed) {
      if (typeof id === 'string' && areaById.has(id)) return new Set([id]);
    }
    return new Set();
  } catch {
    return new Set();
  }
}

function saveExpandedAreas(ids) {
  try {
    localStorage.setItem(TREE_KEY, JSON.stringify([...ids].slice(0, 1)));
  } catch {
    // Expanded groups are a convenience only; storage may be unavailable.
  }
}

function loadRecentIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    // Enforce the write-path invariants on load too: strings only, deduped,
    // at most four. A legacy or tampered value must not render extra buttons
    // or duplicate React keys.
    const seen = new Set();
    const ids = [];
    for (const id of parsed) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length === 4) break;
    }
    return ids;
  } catch {
    return [];
  }
}

function DownloadsContent({ downloads, onClear, treePages, onOpenReport }) {
  const exportPages = treePages.filter((page) => (entryFor(page.id)?.exportFormats?.length ?? 0) > 0);
  const screenOnlyPages = treePages.filter((page) => !(entryFor(page.id)?.exportFormats?.length));
  return (
    <>
      <p className="muted">Session-only history. File contents are never stored here; a request is not proof that your browser saved the file.</p>
      <h3 className="modal-section-title">This session</h3>
      {downloads.length === 0 ? <p className="muted" role="status">No downloads requested in this session.</p> : (
        <>
          <ul className="downloads-list">
            {downloads.map((entry, index) => (
              <li key={`${entry.name}-${entry.at}-${index}`} className="between field">
                <span className="download-name">{entry.name}</span>
                <span className="tag">Requested {new Date(entry.at).toLocaleTimeString('en-GB')}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="text" onClick={onClear}>Clear session history</button>
        </>
      )}
      <h3 className="modal-section-title">Reports with exports</h3>
      <div className="download-shortcuts">
        {exportPages.map((page) => (
          <button key={page.id} type="button" className="item download-shortcut" onClick={() => onOpenReport(page.id)}>
            <Icon name={areaIcon(areaById.get(page.area))} />
            <span>{page.title}<small>{areaLabel(areaById.get(page.area))} · {(entryFor(page.id)?.exportFormats ?? []).map((format) => format.toUpperCase()).join(' / ')}</small></span>
            <Icon name="right" />
          </button>
        ))}
      </div>
      <h3 className="modal-section-title">On-screen reports</h3>
      <div className="download-shortcuts">
        {screenOnlyPages.map((page) => (
          <button key={page.id} type="button" className="item download-shortcut" onClick={() => onOpenReport(page.id)}>
            <Icon name={areaIcon(areaById.get(page.area))} />
            <span>{page.title}<small>{areaLabel(areaById.get(page.area))} · on screen only</small></span>
            <Icon name="right" />
          </button>
        ))}
      </div>
    </>
  );
}

function App({ pages }) {
  const [companies, setCompanies] = useState(null);
  const [view, setView] = useState(null);
  const [scopeDraft, setScopeDraft] = useState(() => scopeDraftFromView(null));
  // The last specific company selection of this page load (AUD-19).
  const previousCompaniesRef = useRef([]);
  const [filterOpenSignal, setFilterOpenSignal] = useState(0);
  const [error, setError] = useState(null);
  // Admin gate (UI-5): roles from companies/myAccess(), fetched once after the
  // companies fetch succeeds. roles null is "not checked yet"; a 401/403 denial
  // resolves to no roles and no error state; any other failure keeps the Admin
  // entry with the hub's error state and no page usable. The shell owns this
  // single fetch (loadAccess below) and shares its settled state with the
  // Settings Access section, so visiting Settings never refetches myAccess().
  const [access, setAccess] = useState({ roles: null, initials: null, scope: null, error: null });
  const [route, setRoute] = useState(() => {
    const parsed = parseHash(window.location.hash);
    return parsed.name === 'skip' ? { name: 'home' } : parsed;
  });
  const [upcomingBack, setUpcomingBack] = useState('reports');
  // UXF-03: an absent saved choice defaults to Group EUR on EUR-capable routes; '1'/'0' are explicit choices.
  const [eurChoice, setEurChoice] = useState(() => readEurChoiceState(browserSessionStorage(), window.location.hash));
  const chosenGroupEur = eurChoice.chosen;
  const eurExplicit = eurChoice.explicit;
  const chooseGroupEur = useCallback((chosen) => {
    const next = Boolean(chosen);
    writeEurChoice(browserSessionStorage(), next);
    setEurChoice({ chosen: next, explicit: true });
  }, []);
  const [scopeRun, setScopeRun] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(null);
  const [scopeRestoreNotice, setScopeRestoreNotice] = useState(null);
  const scopeTouchedRef = useRef(false);
  const scopeDraftTouchedRef = useRef(false);
  const scopePopoverOpenRef = useRef(false);
  const restoreCheckedRef = useRef(false);
  const [needsYou, setNeedsYou] = useState(null);
  const needsYouCacheRef = useRef(new Map());
  // The company choice whose check has answered, found something or not, so the new Home knows when to stop waiting.
  const [needsYouAnswered, setNeedsYouAnswered] = useState('');
  const [initialPreferences] = useState(() => readPreferences(browserStorage()));
  const [theme, setTheme] = useState(initialPreferences.theme);
  const [menuPosition, setMenuPosition] = useState(initialPreferences.menu);
  const [compactHeader, setCompactHeader] = useState(initialPreferences.header === 'compact');
  const [amountMode, setAmountMode] = useState(initialPreferences.amountMode);
  const [chartMode, setChartMode] = useState(initialPreferences.chartMode);
  const [density, setDensity] = useState(initialPreferences.density);
  // Applied Numbers & Currency preferences. Explicit myAccess user/workspace
  // tokens scope the stored payload; until/unless both tokens are present the
  // applied value is the documented default and no key is ever written.
  const accessScope = access.scope ?? null;
  const accessScopeKey = shellScopeKey(accessScope);
  const accessScopeRef = useRef(accessScope);
  const [numberPreferences, setNumberPreferences] = useState(
    () => readShellNumberPreferences(browserStorage(), null),
  );
  // Every screen below formats with the saved format, whether or not it is handed it.
  setSavedNumberFormat(numberPreferences);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] = useState([]);
  const reportIds = useMemo(
    () => pages.filter((page) => page.kind === 'report').map((page) => page.id),
    [pages],
  );
  const [pinnedIds, setPinnedIds] = useState(() => loadPinnedIds(browserStorage(), reportIds));
  const [expandedAreas, setExpandedAreas] = useState(loadExpandedAreas);
  const [recentIds, setRecentIds] = useState(() => {
    const reportIds = new Set(pages.filter((page) => page.kind === 'report').map((page) => page.id));
    return loadRecentIds().filter((id) => reportIds.has(id));
  });
  const paletteRef = useRef(null);
  const paletteOpenerRef = useRef(null);
  const scopeButtonRef = useRef(null);
  const scopeControlRef = useRef(null);
  const scopePopoverRef = useRef(null);
  const scopeWasLoadingRef = useRef(false);
  const searchButtonRef = useRef(null);
  const mobileMenuButtonRef = useRef(null);
  const profileButtonRef = useRef(null);
  const downloadsButtonRef = useRef(null);
  const downloadsOpenerRef = useRef(null);
  const mainContentRef = useRef(null);
  const reportHeadingRef = useRef(null);
  const pendingReportHeadingFocusRef = useRef(false);
  const pendingCompanyScopeRef = useRef(null);
  const sidebarRef = useRef(null);
  const skipLinkRef = useRef(null);
  const menuFocusDoneRef = useRef(false);

  const registered = useMemo(() => [...pages].sort((a, b) => a.order - b.order), [pages]);
  const reportPages = registered.filter((page) => !page.scopeFree);
  const treePages = (() => {
    const seen = new Set();
    return registered.filter((page) => {
      if (page.kind !== 'report' || seen.has(page.id)) return false;
      seen.add(page.id);
      return true;
    });
  })();
  const roles = access.roles;
  const gateLoading = roles === null && !access.error;
  const permittedAdminPages = registered.filter(
    (page) => page.kind === 'admin' && adminPageAllowed(page.id, roles));
  const showAdminEntry = Boolean(access.error) || permittedAdminPages.length > 0;
  const navItems = [...NAV, ...(showAdminEntry ? [{ id: 'admin', label: 'Administration', icon: 'shield' }] : [])];
  const pagesById = new Map(registered.map((page) => [page.id, page]));
  // Bare #/admin renders the Admin home landing inside the hub (no page id);
  // #/admin/<id> keeps opening that admin page. While the gate is loading or
  // after an access error, the landing route stays with the hub so it can show
  // its checking/error state instead of flashing not-found; no page mounts
  // until the gate resolves. Viewer-only roles still fall through to not-found.
  const adminLanding = route.name === 'admin' && !route.id;
  const adminLandingAllowed = adminLanding
    && (gateLoading || Boolean(access.error) || permittedAdminPages.length > 0);
  const routePageId = route.name === 'report' ? route.id
    : route.name === 'information' ? 'information'
      : route.name === 'admin' ? (route.id ?? null) : null;
  const foundPage = routePageId ? registered.find((page) => page.id === routePageId) : undefined;
  // Route ids are kind-checked: #/report/<admin-id> and #/admin/<report-id>
  // are not found, rather than rendering the page under the wrong route. The
  // admin gate is layered on top: a kind-valid admin page the signed-in roles
  // may not use is also not found (no content leak), while the loading and
  // error states keep the hub, which mounts no page in either state.
  const selectedPage = foundPage && (
    (route.name === 'report' && foundPage.kind !== 'admin')
    || (route.name === 'admin' && foundPage.kind === 'admin'
      && (gateLoading || access.error || adminPageAllowed(foundPage.id, roles)))
    || (route.name === 'information' && foundPage.id === 'information')
  ) ? foundPage : undefined;
  const eurPage = supportsEur(route, selectedPage?.id ?? null);
  // The default Group EUR view applies only to EUR-capable routes; an explicit choice keeps its old wording elsewhere.
  const groupEur = chosenGroupEur && (eurPage || eurExplicit);
  const routeArea = route.name === 'area' ? areaById.get(route.id) ?? null : null;
  const selectedUpcoming = route.name === 'upcoming' ? upcoming.find((entry) => entry.id === route.id) : undefined;
  const publicUpcoming = upcoming.filter((entry) => !entry.admin);
  const isNotFound = route.name === 'notFound'
    || (route.name === 'area' && !routeArea)
    || (route.name === 'report' && !selectedPage)
    || (route.name === 'admin' && !selectedPage && !adminLandingAllowed)
    || (route.name === 'upcoming' && !selectedUpcoming);
  const showAdminHub = route.name === 'admin' && (Boolean(selectedPage) || adminLandingAllowed);
  // Home, area and Needs you pages fetch scoped data themselves, so the
  // scope controls work there too; suppression stays for not-found,
  // upcoming, scope-free, admin and Reports library pages. Admin pages are
  // global (no company scope applies), so admin routes show no scope panel
  // either: the hub and the page's own heading are the only headings there.
  // The Reports library is company-independent too (UI-6), so its route is
  // likewise scope-free; suppressing the panel does not suppress the library.
  const showScope = !isNotFound
    && !['reports', 'admin', 'downloads', 'favourites'].includes(route.name)
    && !selectedPage?.scopeFree && !selectedUpcoming;
  const inlineFilterRoutes = ['home', 'home-classic', 'compare', 'report', 'area', 'needs'];
  const showInlineFilter = showScope && inlineFilterRoutes.includes(route.name);
  const reportEntry = selectedPage?.kind === 'report' ? entryFor(selectedPage.id) : null;
  const filterMeta = route.name === 'home' || route.name === 'home-classic' || route.name === 'compare'
    ? {
      context: 'home',
      dateSemantics: 'home',
      currencyModes: ['DOCUMENT', 'LOCAL'],
      filters: ['company_code', 'posting_date', 'month', 'document_date'],
      snapshot: false,
    }
    : reportEntry
      ? {
        context: 'report',
        pageId: reportEntry.id,
        title: reportEntry.title,
        dateSemantics: reportEntry.dateSemantics,
        currencyModes: reportEntry.currencyModes ?? [],
        filters: reportEntry.filters ?? [],
        snapshot: Boolean(reportEntry.snapshot),
        asOf: reportEntry.asOf ?? null,
      }
      : {
        context: route.name === 'area' || route.name === 'needs' ? 'area' : 'general',
        dateSemantics: null,
        currencyModes: ['DOCUMENT', 'LOCAL'],
        filters: [],
      };
  const asOfPageId = selectedPage?.kind === 'report' && filterMeta.context === 'report'
    && ['as-of', 'data-load'].includes(filterMeta.dateSemantics) ? selectedPage.id : null;
  const [reportPageRef, reportAsOf] = useReportAsOf(
    asOfPageId,
    `${selectedPage?.id ?? ''}|${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}|${scopeRun}`,
  );
  const needsYouPublished = needsYou?.state === 'published' ? needsYou : null;
  const needsYouCount = needsYouPublished?.count;
  const areaReports = routeArea
    ? treePages.filter((page) => page.area === routeArea.id)
      .sort((a, b) => compareAreaReports(routeArea, a, b))
      .map((page) => ({ id: page.id, title: page.title }))
    : [];
  const areaComingLater = routeArea
    ? upcoming.filter((entry) => !entry.admin && upcomingAreaFor(entry) === routeArea.id)
      .map((entry) => ({ id: entry.id, title: entry.title }))
    : [];
  const currentAreaId = route.name === 'area' ? route.id
    : selectedPage?.kind === 'report' ? selectedPage.area : null;
  const pagesByArea = orderedAreas.map((area) => ({
    area,
    entries: treePages.filter((page) => page.area === area.id)
      .sort((a, b) => compareAreaReports(area, a, b)),
  }));
  const orderedTreePages = [
    ...pagesByArea.flatMap(({ entries }) => entries),
    ...treePages.filter((page) => !areaById.has(page.area)),
  ];
  const recentPages = recentIds
    .map((id) => treePages.find((page) => page.id === id))
    .filter(Boolean);
  const adminBreadcrumbReady = route.name === 'admin' && !isNotFound && !gateLoading && !access.error
    && (Boolean(selectedPage) || adminLanding);
  const breadcrumbArea = route.name === 'report' && selectedPage?.kind === 'report' && areaById.get(selectedPage.area)
    ? { label: areaLabel(areaById.get(selectedPage.area)), href: hashForArea(selectedPage.area) }
    : adminBreadcrumbReady
      ? { label: 'Administration', href: '#/admin' } : null;
  const crumbTitle = isNotFound ? 'Page not found'
    : routeArea ? areaLabel(routeArea) : selectedUpcoming?.title
      || (route.name === 'admin' && (gateLoading || access.error) ? 'Administration'
        : adminLanding && adminBreadcrumbReady ? 'Admin home' : selectedPage?.title)
      || navItems.find((item) => item.id === route.name)?.label || 'Home';
  const pageEyebrow = selectedPage?.kind === 'admin' ? 'Administration'
    : selectedPage?.kind === 'report' ? areaLabel(areaById.get(selectedPage.area)) || 'REPORT' : 'REFERENCE';
  // One short sentence under the page title; the same shared definition the
  // Reports library and the report's Definition dialog use (no second copy).
  const selectedTitleLine = selectedPage ? titleLineFor(selectedPage.id) : null;

  // AUD-56: a tab is told apart from the others by the page it shows.
  useEffect(() => {
    document.title = `${crumbTitle} · Jones One Dashboard`;
  }, [crumbTitle]);

  // Only confirmed authentication failures (401 or an HTML login redirect
  // page) prompt sign-in. Non-auth errors stay with their panel retry.
  useEffect(() => subscribeAuthRequired((event) => {
    setSessionExpired((previous) => previous ?? event);
  }), []);

  // AUD-74: an export that failed after the reader left its report is said here.
  const [exportFailure, setExportFailure] = useState(null);
  useEffect(() => subscribeExportFailures(setExportFailure), []);

  // The one myAccess() fetch, owned by the shell. Stable across renders so
  // it can be the companies effect's dependency and Settings' retry callback
  // (onRetryAccess) without refetching on ordinary re-renders. A retry first
  // returns the gate to its checking state (roles null, no error), then
  // settles exactly as the first fetch does: 401/403 settle denied with no
  // error, any other failure (including a malformed roles payload) keeps
  // roles [] with the error object the Admin hub displays. It returns the
  // settled outcome so scope restoration validates against real access.
  const loadAccess = useCallback(async () => {
    // Keep any already-settled scope while checking so a retry does not reset
    // the display to unscoped defaults; a new identity replaces it on settle.
    setAccess((previous) => ({ roles: null, initials: null, scope: previous.scope, error: null }));
    try {
      const mine = await json('odata/v4/companies/myAccess()');
      // No trailing period: the hub alert adds its own sentence break.
      if (!Array.isArray(mine?.roles)) throw new Error('The service returned invalid access roles');
      const scope = scopeFromAccessPayload(mine);
      setAccess({ roles: mine.roles, initials: initialsFrom(mine), identity: identityFrom(mine), scope, error: null });
      return { ok: true, roles: mine.roles };
    } catch (failure) {
      const denied = failure.status === 401 || failure.status === 403 || failure.requiresSignIn === true;
      setAccess(denied
        ? { roles: [], name: null, scope: null, error: null }
        : { roles: [], name: null, scope: null, error: failure });
      return { ok: false, denied, failure };
    }
  }, []);

  // Apply a session-scoped saved scope only after myCompanies() and myAccess()
  // have both settled. Auth expiry keeps the saved selection for reload and
  // sign-in; an invalid or revoked selection is cleared and withheld, never
  // rewritten to All companies. An open or explicitly edited top-bar draft is
  // never replaced by this late restore; FilterBar keeps its own dialog draft.
  const restoreSavedScope = useCallback((rows, accessOutcome) => {
    if (restoreCheckedRef.current) return;
    if (scopeTouchedRef.current) {
      // An explicit apply already replaced any saved scope; never restore over it.
      restoreCheckedRef.current = true;
      return;
    }
    const keepDraft = () => scopeDraftTouchedRef.current || scopePopoverOpenRef.current;
    const storedState = inspectStoredScope(browserSessionStorage());
    if (!storedState.present) {
      restoreCheckedRef.current = true;
      return;
    }
    if (!storedState.view) {
      clearStoredScope(browserSessionStorage());
      restoreCheckedRef.current = true;
      setView(null);
      if (!keepDraft()) setScopeDraft(scopeDraftFromView(null));
      setScopeRestoreNotice('Your saved scope is no longer valid. Choose a scope to continue.');
      return;
    }
    const stored = storedState.view;
    if (!accessOutcome || !accessOutcome.ok) {
      const failure = accessOutcome?.failure;
      if (failure?.requiresSignIn || failure?.status === 401) {
        // Keep the saved selection so reload + sign-in can restore it.
        restoreCheckedRef.current = true;
        return;
      }
      clearStoredScope(browserSessionStorage());
      restoreCheckedRef.current = true;
      if (!keepDraft()) setScopeDraft(scopeDraftFromView(null));
      setScopeRestoreNotice('Your saved scope could not be checked. Choose a scope to continue.');
      return;
    }
    const authorizedCodes = Array.isArray(rows)
      ? rows.map((row) => row?.code).filter((code) => typeof code === 'string')
      : [];
    const result = validateStoredScope(stored, { authorizedCodes, roles: accessOutcome.roles });
    restoreCheckedRef.current = true;
    if (result.ok) {
      setView(result.view);
      if (!keepDraft()) setScopeDraft(scopeDraftFromView(result.view));
      setScopeRestoreNotice(null);
      return;
    }
    clearStoredScope(browserSessionStorage());
    setView(null);
    if (!keepDraft()) setScopeDraft(scopeDraftFromView(null));
    setScopeRestoreNotice(result.reason === 'revoked'
      ? 'Your saved scope includes a company you no longer have access to. Choose a scope to continue.'
      : result.reason === 'access'
        ? 'Your access could not be confirmed for the saved scope. Choose a scope to continue.'
        : 'Your saved scope is no longer valid. Choose a scope to continue.');
  }, []);

  const loadCompanies = useCallback(async ({ fresh = false } = {}) => {
    setError(null);
    try {
      const result = await readMyCompanies({ fresh });
      setCompanies(result.value);
      // The admin gate, once, after the companies fetch has succeeded.
      const outcome = await loadAccess();
      restoreSavedScope(result.value, outcome);
    } catch (failure) {
      // A companies failure never reaches myAccess(), so settle the gate
      // denied (no Admin entry; admin routes resolve to not-found) instead
      // of leaving it in the perpetual checking state. The companies error
      // itself stays visible in the scope panel as before.
      setError(failure);
      setAccess({ roles: [], initials: null, scope: null, error: null });
    }
  }, [loadAccess, restoreSavedScope]);

  // One published-check read per company selection, shared by the nav badge,
  // Home and the area panels. Cached by companies (the check ignores dates),
  // so re-applying a scope or returning to a route does not refetch.
  // Unpublished checks cache as null: no badge, never a zero. A thrown
  // failure is not cached, so re-applying the scope retries it.
  useEffect(() => {
    if (!view?.companies) { setNeedsYou(null); return undefined; }
    const key = `${view.companies}|${groupEur ? 'eur' : 'company'}`;
    const answered = view.companies;
    if (needsYouCacheRef.current.has(key)) {
      setNeedsYou(needsYouCacheRef.current.get(key));
      setNeedsYouAnswered(answered);
      return undefined;
    }
    setNeedsYou(null);
    setNeedsYouAnswered('');
    const controller = new AbortController();
    let cancelled = false;
    // AUD-57: nothing is asked of the check while it has no published data.
    isPublished('incomplete-origin')
      .then((published) => (published && !cancelled
        ? fetchNeedsYou(view, controller.signal, { eur: groupEur }) : null))
      .then((result) => {
        if (cancelled) return;
        needsYouCacheRef.current.set(key, result);
        setNeedsYou(result);
        setNeedsYouAnswered(answered);
      })
      .catch(() => {
        if (cancelled) return;
        setNeedsYou(null);
        setNeedsYouAnswered(answered);
      });
    return () => { cancelled = true; controller.abort(); };
  }, [view, groupEur]);

  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  // The host/platform can announce an access change. Re-read the authorised
  // company list so the applied scope is revalidated without closing or
  // replacing an open draft; the server remains the access authority.
  useEffect(() => {
    const onAccessChanged = (event) => {
      // A page-level announcement with explicit roles lets the mounted page
      // present its own denial state; the host still sends a plain event to
      // request a full access re-read.
      if (Array.isArray(event?.detail?.roles)) return;
      loadCompanies({ fresh: true });
    };
    window.addEventListener('jod:access-changed', onAccessChanged);
    return () => window.removeEventListener('jod:access-changed', onAccessChanged);
  }, [loadCompanies]);

  // Revalidate an applied scope whenever the authorised company list is
  // refreshed (access change or retry). A revoked or inaccessible company
  // clears the applied scope and stored selection; it never falls back to All.
  // An open/edited popover draft and its focus are preserved.
  useEffect(() => {
    if (!view || !Array.isArray(companies)) return;
    const reason = scopeAccessError(view, { authorizedCodes: companies.map((row) => row?.code) });
    if (!reason) return;
    clearStoredScope(browserSessionStorage());
    setView(null);
    scopeTouchedRef.current = false;
    if (!scopeDraftTouchedRef.current && !scopePopoverOpenRef.current) {
      setScopeDraft(scopeDraftFromView(null));
    }
    setScopeRestoreNotice(reason === 'revoked' || reason === 'no-companies'
      ? 'Your saved scope includes a company you no longer have access to. Choose a scope to continue.'
      : 'Your saved scope is no longer valid. Choose a scope to continue.');
  }, [view, companies]);

  useEffect(() => { scopePopoverOpenRef.current = scopeOpen; }, [scopeOpen]);

  useEffect(() => {
    if (view?.companies && view.companies !== 'all') previousCompaniesRef.current = scopeDraftFromView(view).chosen;
  }, [view]);

  // Only companies the user can still access are offered back.
  const previousCompanies = () => previousCompaniesRef.current
    .filter((code) => companies?.some((company) => company.code === code));

  useEffect(() => {
    applyPreferencesToDocument(document, { theme, amountMode, chartMode, density });
  }, [theme, amountMode, chartMode, density]);
  useEffect(() => { writePreference(browserStorage(), 'theme', theme); }, [theme]);
  useEffect(() => { writePreference(browserStorage(), 'menu', menuPosition); }, [menuPosition]);
  useEffect(() => {
    writePreference(browserStorage(), 'header', compactHeader ? 'compact' : 'regular');
  }, [compactHeader]);
  useEffect(() => { writePreference(browserStorage(), 'amountMode', amountMode); }, [amountMode]);
  useEffect(() => { writePreference(browserStorage(), 'chartMode', chartMode); }, [chartMode]);
  useEffect(() => { writePreference(browserStorage(), 'density', density); }, [density]);
  useEffect(() => {
    const onStorage = (event) => {
      const next = preferenceFromStorageEvent(event.key, event.newValue);
      if (!next) return;
      if (next.name === 'theme') setTheme(next.value);
      else if (next.name === 'menu') setMenuPosition(next.value);
      else if (next.name === 'header') setCompactHeader(next.value === 'compact');
      else if (next.name === 'amountMode') setAmountMode(next.value);
      else if (next.name === 'chartMode') setChartMode(next.value);
      else if (next.name === 'density') setDensity(next.value);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Numbers & Currency scope: read the applied format for the explicit
  // myAccess user/workspace tokens and reset it from that identity's storage
  // whenever the tokens change, so one user's format never carries to another
  // user, workspace or an unscoped session. No storage write happens here.
  useEffect(() => {
    accessScopeRef.current = accessScope;
    setNumberPreferences(readShellNumberPreferences(browserStorage(), accessScope));
  }, [accessScope]);

  // Same-tab Save notifications from Settings (and cross-tab storage events
  // for the exact scoped key) update the mounted app without refetching data.
  // Notifications for another scope are ignored; listeners are cleaned up.
  useEffect(() => {
    const unsubscribe = subscribeNumberPreferences((next, meta) => {
      const accepted = acceptNumberPreferencesNotification(next, meta, accessScopeRef.current);
      if (accepted) setNumberPreferences(accepted);
    });
    const onNumberStorage = (event) => {
      const next = numberPreferencesFromStorageEventForScope(event, accessScopeRef.current);
      if (next) setNumberPreferences(next);
    };
    window.addEventListener('storage', onNumberStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onNumberStorage);
    };
  }, []);

  const updateNumberPreferences = useCallback((next) => {
    setNumberPreferences(normalizeNumberPreferences(next));
  }, []);

  // UXF-03: an explicit Group EUR choice is kept for this tab and written into the address of a page that shows EUR.
  // The default (no saved choice) is Group EUR but writes neither storage nor the address until the reader chooses.
  useEffect(() => { markEntry(window.history); }, []);
  useEffect(() => {
    if (!['report', 'home', 'needs', 'area', 'compare'].includes(route.name)) return;
    const explicitEur = eurExplicit || eurInAddress(window.location.hash);
    const next = addressWithEur(window.location.hash, groupEur && eurPage && explicitEur);
    if (next !== window.location.hash) window.history.replaceState(window.history.state, '', next);
  }, [route, groupEur, eurPage, eurExplicit]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash(window.location.hash);
      if (parsed.name === 'skip') return;
      const canonical = canonicalAdminHash(parsed);
      if (canonical) window.history.replaceState(null, '', canonical);
      if (eurInAddress(window.location.hash) && !seenEntry(window.history)) chooseGroupEur(true);
      markEntry(window.history);
      setRoute(parsed);
      setPaletteOpen(false);
      setProfileOpen(false);
      // The toolbar Downloads button both opens the session dialog and routes
      // to the Downloads page, so a hash change to that page keeps it open.
      if (parsed.name !== 'downloads') setDownloadsOpen(false);
      setSearch('');
      setMenuOpen(false);
      setScopeOpen(false);
      scopePopoverOpenRef.current = false;
      scopeDraftTouchedRef.current = false;
      // Report pages that still own their star control write the same storage
      // key; reload the shared favourites on every route change so the rail,
      // area pages and My favourites agree immediately.
      setPinnedIds(loadPinnedIds(browserStorage(), reportIds));
      // When the hash change unmounts the focused control (browser Back or a
      // direct hash link), keep keyboard users on the page content instead of
      // dropping focus onto the document body.
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body) mainContentRef.current?.focus();
      });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [reportIds, chooseGroupEur]);

  // A direct visit to a legacy admin hash (for example #/admin/settings-admin)
  // resolves through the router and rewrites the address to the canonical route.
  useEffect(() => {
    const canonical = canonicalAdminHash(route);
    if (canonical) window.history.replaceState(null, '', canonical);
  }, [route]);

  // Choosing a company from the palette on a scope-free route first moves to
  // Overview; once that route renders with scope controls, open the popover
  // with the authorised code already chosen. The hashchange closes the
  // popover, so this opens it after the route has settled.
  useEffect(() => {
    if (!pendingCompanyScopeRef.current || !showScope) return;
    pendingCompanyScopeRef.current = null;
    scopePopoverOpenRef.current = true;
    setScopeOpen(true);
  }, [route, showScope]);

  // Only the active area group stays open: navigation to an area or report
  // expands that group and collapses every other one, so the rail never turns
  // into a long scrolling list. A corrupt storage entry falls back to none.
  useEffect(() => {
    if (!currentAreaId || !areaById.has(currentAreaId)) return;
    setExpandedAreas((previous) => {
      if (previous.size === 1 && previous.has(currentAreaId)) return previous;
      const next = new Set([currentAreaId]);
      saveExpandedAreas(next);
      return next;
    });
  }, [route, currentAreaId]);

  useEffect(() => {
    if (route.name !== 'report' || selectedPage?.kind !== 'report') return;
    setRecentIds((previous) => {
      const next = [route.id, ...previous.filter((id) => id !== route.id)].slice(0, 4);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // Recent reports are a convenience only; storage may be unavailable.
      }
      return next;
    });
  }, [route, selectedPage]);

  // A report opened from the library (navigateById with focusReportHeading)
  // moves keyboard focus to the new page's heading once the route renders;
  // other navigation keeps its existing focus rules.
  useEffect(() => {
    if (!pendingReportHeadingFocusRef.current || !selectedPage) return;
    pendingReportHeadingFocusRef.current = false;
    const frame = requestAnimationFrame(() => reportHeadingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [route, selectedPage]);

  useEffect(() => {
    if (!menuOpen) {
      menuFocusDoneRef.current = false;
      return undefined;
    }
    // Opening the drawer focuses its first control (Overview). Closing returns
    // focus to the menu button or main content (Escape handler below).
    if (menuFocusDoneRef.current) return undefined;
    menuFocusDoneRef.current = true;
    const frame = requestAnimationFrame(() => {
      const firstControl = sidebarRef.current?.querySelector('.rail-nav button:not([disabled]), .rail-nav a[href]');
      (firstControl ?? mainContentRef.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen]);

  // Session-only download history: record anchor downloads requested by any
  // report (no file bytes, no URLs, nothing persisted). The browser decides
  // whether the file is saved, so the list says "Requested", never "saved".
  useEffect(() => {
    const proto = window.HTMLAnchorElement?.prototype;
    if (!proto) return undefined;
    const original = proto.click;
    proto.click = function recordDownloadClick() {
      const name = this.getAttribute('download');
      if (name) {
        setDownloads((previous) => [{ name, at: Date.now() }, ...previous].slice(0, 8));
      }
      return original.apply(this, arguments);
    };
    return () => { proto.click = original; };
  }, []);

  // Opening the scope popover (top-bar button, scope prompt, empty-state
  // button or palette action) moves focus to its first control; a pointer
  // press outside the scope control closes it without moving focus, so the
  // clicked control keeps focus.
  useEffect(() => {
    if (!scopeOpen) return undefined;
    const firstControl = scopePopoverRef.current?.querySelector('.scope-form input:not([disabled]), .scope-form button:not([disabled])')
      ?? scopePopoverRef.current?.querySelector('button:not([disabled])');
    firstControl?.focus();
    const onPointerDown = (event) => {
      if (!scopeControlRef.current?.contains(event.target)) {
        setScopeOpen(false);
        scopePopoverOpenRef.current = false;
        scopeDraftTouchedRef.current = false;
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [scopeOpen]);

  // If the popover opened while company codes were still loading, the
  // opening effect above can only focus the close button. Track the
  // loading state so the loading-to-loaded transition (companies arrived
  // or the load failed) moves focus to the first form control — or the
  // close button on error — without stealing focus on later updates.
  useEffect(() => {
    const loading = companies === null && !error;
    const wasLoading = scopeWasLoadingRef.current;
    scopeWasLoadingRef.current = loading;
    if (!scopeOpen || !wasLoading || loading) return;
    const firstControl = scopePopoverRef.current?.querySelector('.scope-form input:not([disabled]), .scope-form button:not([disabled])')
      ?? scopePopoverRef.current?.querySelector('button:not([disabled])');
    firstControl?.focus();
  }, [scopeOpen, companies, error]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        paletteOpenerRef.current = searchButtonRef.current;
        setPaletteOpen(true);
      }
      if (paletteOpen && event.key === 'Tab') {
        const controls = [...(paletteRef.current?.querySelectorAll('input:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') || [])];
        const first = controls[0];
        const last = controls.at(-1);
        if (first && last && (!paletteRef.current.contains(document.activeElement)
          || (event.shiftKey && document.activeElement === first)
          || (!event.shiftKey && document.activeElement === last))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
      if (paletteOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const options = [...(paletteRef.current?.querySelectorAll('.palette-results button') || [])];
        if (options.length) {
          event.preventDefault();
          const current = options.indexOf(document.activeElement);
          const next = event.key === 'ArrowDown'
            ? (current + 1) % options.length
            : (current <= 0 ? options.length - 1 : current - 1);
          options[next].focus();
        }
      }
      if (menuOpen && event.key === 'Tab' && window.matchMedia(DRAWER_QUERY).matches) {
        const controls = [...(sidebarRef.current?.querySelectorAll('button:not([disabled]), a[href]') || [])]
          .filter((control) => control.getClientRects().length);
        const leavingForward = !event.shiftKey && controls.at(-1) === document.activeElement;
        const leavingBackward = event.shiftKey && controls[0] === document.activeElement;
        if (leavingForward || leavingBackward) {
          event.preventDefault();
          setMenuOpen(false);
          requestAnimationFrame(() => {
            if (leavingForward) mobileMenuButtonRef.current?.focus();
            else skipLinkRef.current?.focus();
          });
        }
      }
      if (event.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
          setMenuOpen(false);
          requestAnimationFrame(() => paletteOpenerRef.current?.focus());
        } else if (scopeOpen) {
          setScopeOpen(false);
          scopePopoverOpenRef.current = false;
          scopeDraftTouchedRef.current = false;
          requestAnimationFrame(() => scopeButtonRef.current?.focus());
        } else if (menuOpen) {
          setMenuOpen(false);
          requestAnimationFrame(() => {
            const opener = mobileMenuButtonRef.current;
            if (opener?.getClientRects().length) opener.focus();
            else mainContentRef.current?.focus();
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, paletteOpen, scopeOpen]);

  const navigateToHash = (hash, moveFocus) => {
    setPaletteOpen(false);
    setSearch('');
    setMenuOpen(false);
    if (window.location.hash !== hash) window.location.hash = hash;
    if (moveFocus) requestAnimationFrame(() => mainContentRef.current?.focus());
  };
  const navigateTo = (nextRoute, moveFocus = false) => navigateToHash(buildHash(nextRoute), moveFocus);

  // Report pages that bind their tab and slice to the route call this with the
  // full next state. A no-op never writes the hash, and a new state pushes a
  // history entry through the router helper so browser Back returns to the
  // previous tab/slice. The company scope stays in shell state and is never
  // part of the hash.
  const updateReportRoute = (next) => {
    if (route.name !== 'report' || !selectedPage) return;
    const nextTab = next?.tab === 'rows' || next?.tab === 'exports' ? next.tab : null;
    const nextSlice = typeof next?.slice === 'string' && next.slice !== '' ? next.slice : null;
    const currentTab = route.tab ?? null;
    const currentSlice = route.slice ?? null;
    if (nextTab === currentTab && nextSlice === currentSlice) return;
    const nextRoute = { name: 'report', id: route.id, tab: nextTab, slice: nextSlice };
    // Update the shell route with the user's action immediately: browser Back
    // can arrive before the hashchange for this action is dispatched, and the
    // restored URL must still change route props so the page leaves its local
    // optimistic tab/slice. Direct links and Back/Forward still arrive through
    // the hashchange handler.
    setRoute(nextRoute);
    navigateTo(nextRoute);
  };

  const toggleArea = (id) => setExpandedAreas((previous) => {
    const next = previous.has(id) ? new Set() : new Set([id]);
    saveExpandedAreas(next);
    return next;
  });

  // Shim for existing onNavigate/upcoming/scope-apply/palette callers:
  // an id becomes its hash route (registered page, area, NAV item or upcoming).
  const navigateById = (id, options) => {
    const focusReportHeading = options?.focusReportHeading === true;
    const moveFocus = paletteOpen || menuOpen || route.name === 'upcoming';
    const destination = upcoming.find((entry) => entry.id === id);
    if (destination) {
      // Non-admin upcoming entries go back to the Reports library: the old
      // 'areas' page is retired, so it must never be a back target again.
      const parent = destination.admin ? destination.parent : 'reports';
      const currentId = route.name === 'report' ? route.id
        : route.name === 'information' ? 'information'
          : route.name === 'admin' ? selectedPage?.id : route.name;
      setUpcomingBack(['reports', 'settings', 'home', 'home-classic', 'compare', 'favourites', 'downloads'].includes(currentId) ? currentId
        : currentId === destination.parent && destination.admin ? currentId : parent);
      navigateTo({ name: 'upcoming', id }, true);
      return;
    }
    if (id === 'admin') {
      navigateTo({ name: 'admin' }, moveFocus);
      return;
    }
    if (id === 'information') {
      navigateTo({ name: 'information' }, moveFocus);
      return;
    }
    const page = registered.find((candidate) => candidate.id === id);
    if (page) {
      if (focusReportHeading) pendingReportHeadingFocusRef.current = true;
      navigateTo(page.kind === 'admin' ? { name: 'admin', id } : { name: 'report', id }, focusReportHeading ? false : moveFocus);
      return;
    }
    if (id === 'home' || id === 'home-classic' || id === 'compare' || id === 'needs' || id === 'favourites'
      || id === 'reports' || id === 'downloads' || id === 'settings') {
      navigateTo({ name: id }, moveFocus);
      return;
    }
    if (areaById.has(id)) {
      navigateTo({ name: 'area', id }, moveFocus);
      return;
    }
    navigateTo({ name: 'notFound' }, moveFocus);
  };

  // One opener for the top-bar button, the scope prompt, the report
  // empty-state button and the palette action; the focus effect moves focus
  // into the popover. Applying or Esc closes it and returns focus to the
  // scope button.
  // Opening a scope draft always copies the applied view; an explicit edit is
  // tracked separately so a late saved-scope restore can never replace it.
  const openScopePopover = () => {
    if (!scopeOpen) {
      scopeDraftTouchedRef.current = false;
      setScopeDraft(scopeDraftFromView(view, previousCompanies()));
    }
    scopePopoverOpenRef.current = true;
    setScopeOpen(true);
  };
  const updateScopeDraft = (next) => {
    scopeDraftTouchedRef.current = true;
    setScopeDraft(next);
  };
  const openCompanyInScope = (code) => {
    const companyCode = String(code ?? '').trim();
    if (!companyCode) return;
    setPaletteOpen(false);
    setSearch('');
    scopeDraftTouchedRef.current = true;
    setScopeDraft({ ...scopeDraftFromView(view), all: false, chosen: [companyCode] });
    if (showScope) {
      scopePopoverOpenRef.current = true;
      setScopeOpen(true);
      return;
    }
    pendingCompanyScopeRef.current = companyCode;
    navigateTo({ name: 'home' });
  };
  const openFilterDialog = () => setFilterOpenSignal((value) => value + 1);
  const closeScopePopover = (returnFocus = false) => {
    setScopeOpen(false);
    scopePopoverOpenRef.current = false;
    scopeDraftTouchedRef.current = false;
    if (returnFocus) requestAnimationFrame(() => scopeButtonRef.current?.focus());
  };
  const applyScope = (next) => {
    const fromPopover = scopeOpen;
    const normalized = nextScopeView({
      all: next?.companies === 'all',
      chosen: next?.companies && next.companies !== 'all'
        ? String(next.companies).split(',').map((code) => code.trim()).filter(Boolean)
        : [],
      from: next?.from ?? '',
      to: next?.to ?? '',
      currency: next?.currency,
    }, { allowDocument: filterMeta.context === 'report', companies });
    // A blocked, empty or revoked selection is never applied and never All.
    if (!normalized) return;
    scopeTouchedRef.current = true;
    scopeDraftTouchedRef.current = false;
    scopePopoverOpenRef.current = false;
    setScopeRestoreNotice(null);
    setView(normalized);
    setScopeDraft(scopeDraftFromView(normalized, previousCompanies()));
    // Replace any earlier saved scope so a change never leaves incompatible
    // stored state behind.
    if (!writeStoredScope(browserSessionStorage(), normalized)) {
      clearStoredScope(browserSessionStorage());
    }
    setScopeRun((run) => run + 1);
    setScopeOpen(false);
    // Home, area and Needs you render the scoped view themselves, so
    // applying a scope there stays on the route instead of jumping to the
    // first report.
    if (!selectedPage && reportPages[0] && !['home', 'home-classic', 'compare', 'area', 'needs', 'reports', 'settings', 'downloads', 'favourites'].includes(route.name)) navigateById(reportPages[0].id);
    // Only the top-bar popover returns focus to the scope button; the modal
    // filter dialog returns focus to its own opener in FilterBar.
    if (fromPopover) requestAnimationFrame(() => scopeButtonRef.current?.focus());
  };

  // Selecting "View only S002" in a company drawer narrows the applied scope to
  // that one authorised code while keeping the applied period and currency
  // basis. The filter bar, scope band and panels update from the same view
  // state; focus moves to the main region because the drawer opener may be
  // replaced when the scope narrows.
  const selectCompanyScope = (code) => {
    const codes = canonicalCompanyCodes([code]);
    if (codes.length === 0) return;
    applyScope({
      companies: codes.join(','),
      from: view?.from ?? '',
      to: view?.to ?? '',
      currency: view?.currency === 'document' ? 'document' : 'company',
    });
    requestAnimationFrame(() => mainContentRef.current?.focus());
  };

  // Home uses one target convention: a page id, 'needs', or 'area:<id>'.
  // Page and NAV ids go through navigateById; an area target hashes straight
  // to the area route (navigateById takes bare area ids, not 'area:<id>').
  const navigateFromHome = (target) => {
    if (typeof target === 'string' && target.startsWith('area:')) {
      navigateTo({ name: 'area', id: target.slice('area:'.length) });
      return;
    }
    navigateById(target);
  };

  const togglePinned = (id) => {
    setPinnedIds((previous) => {
      const next = togglePinnedId(previous, id);
      savePinnedIds(browserStorage(), next);
      return next;
    });
  };
  const openSearchPalette = () => {
    paletteOpenerRef.current = searchButtonRef.current;
    setPaletteOpen(true);
  };

  // Permitted palette index: navigation destinations and areas, ready
  // registered reports with their decision questions and library definitions,
  // permitted admin pages, static coming-later entries, the caller's own
  // company codes/names from myCompanies(), and the existing appearance/scope
  // actions. Every target has one stable key, so duplicate results never
  // appear; matching uses metadata text only and never financial data.
  const paletteEntries = [];
  const paletteKeys = new Set();
  const addPaletteEntry = (entry) => {
    if (!entry || paletteKeys.has(entry.key)) return;
    paletteKeys.add(entry.key);
    paletteEntries.push(entry);
  };
  for (const item of navItems) {
    addPaletteEntry(paletteEntry(
      `nav:${item.id}`,
      item.label,
      'Page',
      [item.id, ...(NAV_KEYWORDS[item.id] ?? [])],
      () => (item.id === 'settings'
        ? navigateTo({ name: 'settings', section: 'appearance' }, true)
        : navigateById(item.id)),
    ));
  }
  for (const area of orderedAreas) {
    addPaletteEntry(paletteEntry(
      `area:${area.id}`,
      areaLabel(area),
      'Area',
      [area.id, area.name, area.title, area.question, area.blurb],
      () => navigateTo({ name: 'area', id: area.id }, true),
    ));
  }
  for (const page of orderedTreePages) {
    if (!reportAllowedForRoles(page, roles)) continue;
    const area = areaById.get(page.area);
    const entry = entryFor(page.id);
    addPaletteEntry(paletteEntry(
      `report:${page.id}`,
      page.title,
      areaLabel(area) || 'Report',
      [
        page.id,
        entry?.label,
        entry?.path,
        area?.id,
        areaLabel(area),
        SEARCH_QUESTIONS[page.id],
        SEARCH_DEFINITIONS[page.id],
      ],
      () => navigateById(page.id),
    ));
  }
  for (const page of registered) {
    if (page.kind !== 'admin' || !adminPageAllowed(page.id, roles)) continue;
    addPaletteEntry(paletteEntry(
      `admin:${page.id}`,
      page.title,
      'Admin',
      [page.id, entryFor(page.id)?.label],
      () => navigateById(page.id),
    ));
  }
  for (const entry of publicUpcoming) {
    addPaletteEntry(paletteEntry(
      `upcoming:${entry.id}`,
      entry.title,
      'Upcoming',
      [entry.id, entry.title, entry.description],
      () => navigateById(entry.id),
    ));
  }
  const authorisedCompanies = Array.isArray(companies)
    ? [...(new Map(companies
      .filter((company) => company && typeof company.code === 'string' && company.code.trim() !== '')
      .map((company) => {
        const code = company.code.trim();
        const name = typeof company.name === 'string' ? company.name.trim() : '';
        return [code.toUpperCase(), { code, name }];
      })).values())].sort((a, b) => a.code.localeCompare(b.code))
    : [];
  for (const company of authorisedCompanies) {
    addPaletteEntry(paletteEntry(
      `company:${company.code}`,
      company.name ? `${company.code} · ${company.name}` : company.code,
      'Company',
      [company.code, company.name],
      () => openCompanyInScope(company.code),
    ));
  }
  addPaletteEntry(paletteEntry(
    'action:theme',
    theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme',
    'Appearance',
    ['theme', 'appearance', 'dark', 'light'],
    () => { setTheme(theme === 'light' ? 'dark' : 'light'); setPaletteOpen(false); },
  ));
  if (showScope) {
    addPaletteEntry(paletteEntry(
      'action:scope',
      'Choose report scope',
      'Company and dates',
      ['scope', 'company', 'companies', 'dates', 'filter'],
      () => {
        if (['home', 'home-classic', 'compare'].includes(route.name)) setFilterOpenSignal((value) => value + 1);
        else openScopePopover();
        setPaletteOpen(false);
      },
    ));
  }
  const paletteQuery = normalizeSearchText(search);
  const paletteResults = paletteEntries
    .filter((item) => !paletteQuery || item.searchText.includes(paletteQuery))
    .map((item, index) => ({ item, index, score: paletteMatchScore(item, paletteQuery) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map(({ item }) => item);

  const scopeLabel = view ? `${view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ')}${view.from && view.to ? ` · ${datedText(view.from)} to ${datedText(view.to)}` : ''}` : 'No scope selected';
  const PageComponent = selectedPage?.Page;
  const filterBar = showInlineFilter ? (
    <FilterBar
      groupEur={{ chosen: groupEur, supported: eurPage, onChange: chooseGroupEur }}
      companies={companies}
      error={error}
      view={view}
      onApply={applyScope}
      onRetry={error && !error.requiresSignIn ? loadCompanies : undefined}
      meta={filterMeta}
      openSignal={filterOpenSignal}
      previousCompanies={previousCompanies()}
      choices={route.name === 'home'}
    />
  ) : null;

  return (
    <div className={`app-shell menu-${menuPosition}${compactHeader ? ' compact-header' : ''}`}>
      <style>{REPORT_STATUS_STYLES}{REQUEST_NOTICE_STYLES}</style>
      <a ref={skipLinkRef} className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        mainContentRef.current?.focus();
      }}>Skip to content</a>
      <aside ref={sidebarRef} className={`sidebar${menuOpen ? ' menu-open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <BrandMark />
          <span>Jones One<small>Finance</small></span>
        </div>
        <nav className="primary-nav rail-nav" id="primary-nav" aria-label="Primary">
          <div className="navhead">Workspace</div>
          {WORKSPACE_NAV.map((item) => {
            const active = route.name === item.id;
            const badgeCount = item.id === 'needs' && needsYouPublished?.count > 0 ? needsYouPublished.count : 0;
            const accessible = badgeCount
              ? `${item.label}, ${badgeCount} incomplete-origin group${badgeCount === 1 ? '' : 's'}`
              : item.label;
            return (
              <button key={item.id} className={`navitem nav-link${active ? ' on active' : ''}`} type="button"
                onClick={() => navigateById(item.id)} aria-current={active ? 'page' : undefined}>
                <Icon name={item.icon} />
                <span className="nav-label" aria-hidden="true">{item.label}</span>
                {badgeCount > 0 && <span className="bubble" aria-hidden="true">{badgeCount}</span>}
                <span className="visually-hidden">{accessible}</span>
              </button>
            );
          })}
          <div className="navhead">Business areas</div>
          <nav className="report-nav" id="area-tree-list" aria-label="Registered reports">
            {pagesByArea.map(({ area, entries }) => {
              const expanded = expandedAreas.has(area.id);
              const areaActive = (route.name === 'area' && route.id === area.id)
                || (selectedPage?.kind === 'report' && selectedPage.area === area.id);
              const label = areaLabel(area);
              return (
                <div className="navset" key={area.id}>
                  <NavPair
                    icon={areaIcon(area)}
                    label={label}
                    selected={areaActive}
                    current={route.name === 'area' && route.id === area.id}
                    expanded={expanded}
                    subnavId={`area-reports-${area.id}`}
                    toggleName={`${expanded ? 'Collapse' : 'Expand'} ${label} reports`}
                    onNavigate={() => navigateById(area.id)}
                    onToggle={() => toggleArea(area.id)}
                  />
                  {expanded && entries.length > 0 && (
                    <div className="subnav area-reports" id={`area-reports-${area.id}`}>
                      {entries.map((page) => (
                        <div className="report-row" key={page.id}>
                          <button className={`report-link${route.name === 'report' && route.id === page.id ? ' on active' : ''}`} type="button"
                            onClick={() => navigateById(page.id)}
                            title={page.title}
                            aria-current={route.name === 'report' && route.id === page.id ? 'page' : undefined}>
                            <span>{page.title}</span>
                          </button>
                          <ReportStatusDot page={page} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {registered.length === 0 && <p className="empty-nav">No reports are registered yet.</p>}
          </nav>
          <AvailabilityLegend />
          <div className="navhead">Tools</div>
          <a className={`navitem nav-link all-reports-link${route.name === 'reports' ? ' on active' : ''}`} href="#/reports"
            aria-current={route.name === 'reports' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
            <Icon name="folder" />
            <span className="nav-label" aria-hidden="true">Reports</span>
            <span className="visually-hidden">Reports</span>
          </a>
          {showAdminEntry && (
            <button className={`navitem nav-link${route.name === 'admin' ? ' on active' : ''}`} type="button"
              onClick={() => navigateById('admin')} aria-current={route.name === 'admin' ? 'page' : undefined}>
              <Icon name="shield" />
              <span className="nav-label" aria-hidden="true">Administration</span>
              <span className="visually-hidden">Administration</span>
            </button>
          )}
        </nav>
        {recentPages.length > 0 && (
          <div className="pinned-recent">
            <div className="reports-label pinned-recent-label">PINNED &amp; RECENT</div>
            <nav className="pinned-nav" aria-label="Pinned and recent reports">
              {recentPages.map((page) => (
                <div className="report-row" key={page.id}>
                  <button className={`report-link${route.name === 'report' && route.id === page.id ? ' on active' : ''}`} type="button"
                    onClick={() => navigateById(page.id)}
                    title={page.title}
                    aria-current={route.name === 'report' && route.id === page.id ? 'page' : undefined}>
                    <span>{page.title}</span>
                  </button>
                  <ReportStatusDot page={page} />
                </div>
              ))}
            </nav>
          </div>
        )}
        <div className="bottom">
          <BridgeArtwork />
          <div className="sidebar-foot foot">{access.identity?.environment && <><span className="environment-dot" /> {access.identity.environment} workspace<br /></>}
            <small>Scope and data version appear on each report</small></div>
        </div>
      </aside>
      {menuOpen && <div className="veil" aria-hidden="true" onClick={() => setMenuOpen(false)} />}

      <div className="workspace">
        <header className="topbar">
          <button ref={mobileMenuButtonRef} className="icbtn mobile mobile-menu-button" type="button" aria-label="Open navigation"
            aria-expanded={menuOpen} aria-controls="primary-nav" onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name="menu" />
          </button>
          <div className="row crumb">
            {breadcrumbArea ? (
              <>
                <a className="breadcrumb-link" href={breadcrumbArea.href}>{breadcrumbArea.label}</a>
                <Icon name="right" />
              </>
            ) : (
              <>
                <a className="crumb-root" href="#/home" onClick={(event) => {
                  event.preventDefault();
                  navigateById('home');
                }}>Workspace</a>
                <Icon name="right" />
              </>
            )}
            <b>{crumbTitle}</b>
          </div>
          <div className="topbar-actions actions end">
            {showScope && <div className="scope-control" ref={scopeControlRef}>
              {!['home', 'home-classic', 'compare'].includes(route.name) && (
                <button ref={scopeButtonRef} className="button scope-summary" type="button" aria-expanded={scopeOpen}
                  aria-controls="scope-popover" onClick={() => (scopeOpen ? closeScopePopover() : openScopePopover())}>
                  <span className={`scope-dot${view ? ' selected' : ''}`} />{scopeLabel}<Icon name="down" />
                </button>
              )}
              {scopeOpen && <div ref={scopePopoverRef} className="scope-popover panel" id="scope-popover" role="dialog" aria-label="Report scope" tabIndex={-1}>
                <div className="scope-popover-head"><div><p className="eyebrow">REPORT CONTROLS</p><h2>Choose your scope</h2>
                  <p className="muted">Choose company codes and, if needed, a complete posting date range. “All companies” is an explicit choice.</p></div>
                  <button type="button" className="icon-button" aria-label="Close scope controls" onClick={() => closeScopePopover(true)}>×</button></div>
                {error && <p role="alert" className="inline-error">{error.message}
                  {!error.requiresSignIn && <> <button type="button" className="text" onClick={loadCompanies}>Retry</button></>}</p>}
                {companies ? <CompanyPicker companies={companies} view={view} onApply={applyScope}
                  draft={scopeDraft} onDraftChange={updateScopeDraft} meta={filterMeta}
                  groupEur={{ chosen: groupEur, supported: eurPage, onChange: chooseGroupEur }} />
                  : !error && <p role="status" className="muted">Loading company codes…</p>}
              </div>}
            </div>}
            <button ref={searchButtonRef} className="btn search search-button" type="button" aria-label="Search Ctrl K" title="Search (Ctrl K)"
              onClick={(event) => { paletteOpenerRef.current = event.currentTarget; setPaletteOpen(true); }}>
              <Icon name="search" /><span>Search</span>{' '}<kbd>Ctrl K</kbd>
            </button>
            <button ref={downloadsButtonRef} className="icbtn downloads-button" type="button" aria-label="Downloads" title="Downloads"
              onClick={() => {
                downloadsOpenerRef.current = downloadsButtonRef.current;
                navigateTo({ name: 'downloads' });
                setDownloadsOpen(true);
              }}>
              <Icon name="export" />
            </button>
            <button className="icbtn help-button" type="button" aria-label="Information and definitions" title="Information"
              onClick={() => navigateById('information')}>
              <Icon name="info" />
            </button>
            <button className="icbtn theme-button" type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`} title="Change theme">
              <Icon name={theme === 'light' ? 'moon' : 'sun'} />
            </button>
            <button ref={profileButtonRef} className="avatar" type="button" title="Profile and preferences"
              aria-haspopup="dialog" aria-expanded={profileOpen} onClick={() => setProfileOpen(true)}>
              <span aria-hidden="true">{access.initials ?? <Icon name="user" />}</span><span className="visually-hidden">Profile and preferences</span>
            </button>
          </div>
        </header>

        <main ref={mainContentRef} id="main-content" className="content" tabIndex={-1}>
          {sessionExpired && (
            <div className="session-expired-banner" role="alert" data-session-expired="true"
              data-status={sessionExpired.status ?? undefined}
              data-correlation-id={sessionExpired.correlationId ?? undefined}>
              <span className="banner-icon" aria-hidden="true">!</span>
              <p>
                <strong>Session expired</strong>{' '}
                <span>Your session has expired. Sign in again to reload this data.</span>
              </p>
              <button type="button" className="button button-primary" onClick={signInAgain}>
                Reload and sign in
              </button>
            </div>
          )}
          {exportFailure && (
            <div className="export-failed-banner" role="alert">
              <p>
                <strong>{`${registered.find((page) => `#/report/${page.id}` === exportFailure.page)?.title ?? 'An'} export did not finish`}</strong>{' '}
                <span>{exportFailure.message}</span>
              </p>
              <button type="button" className="button" onClick={() => setExportFailure(null)}>Dismiss</button>
            </div>
          )}
          {scopeRestoreNotice && (
            <div className="scope-restore-notice" role="alert" data-scope-restore-error="true">
              <span>{scopeRestoreNotice}</span>
              <button type="button" className="button" onClick={() => {
                if (['home', 'home-classic', 'compare'].includes(route.name)) setFilterOpenSignal((value) => value + 1);
                else openScopePopover();
              }}>Change scope</button>
            </div>
          )}
          <div className="status-banner" role="note">
            <span className="banner-icon" aria-hidden="true">i</span>
            <p><strong>Unaudited management information</strong><span>Figures are for review until reconciled with SAP.</span></p>
            {access.identity?.environment && <span className="banner-tag">{access.identity.environment.toUpperCase()}</span>}
          </div>

          {showScope && !showInlineFilter && !scopeOpen && !view && <button className="scope-prompt panel" type="button" onClick={openScopePopover}>
            <span className="scope-prompt-icon" aria-hidden="true">⌖</span><span><strong>Set a company and date range</strong><small>Choose what each report will show. No scope is selected by default.</small></span>
            <span className="prompt-action">Choose scope →</span>
          </button>}

          {route.name === 'home' && <HomeNextPage view={view} companies={companies} companiesError={error}
            filterBar={filterBar}
            groupEur={groupEur}
            onRetryCompanies={loadCompanies}
            onShowAll={() => applyScope({ companies: 'all', from: '', to: '', currency: 'company' })}
            onOpenScope={openFilterDialog}
            onNavigate={navigateFromHome}
            // Opening a company, or going back, removes the control that was used: focus moves to the page.
            onChooseCompanies={(codes) => {
              applyScope({ companies: codes, from: view?.from ?? '', to: view?.to ?? '', currency: 'company' });
              requestAnimationFrame(() => mainContentRef.current?.focus());
            }}
            amountMode={amountMode}
            onAmountModeChange={setAmountMode}
            chartMode={chartMode}
            onChartModeChange={setChartMode}
            numberPreferences={numberPreferences}
            needs={needsYouAnswered !== view?.companies ? 'pending'
              : needsYouPublished ? { count: needsYouPublished.count } : 'unavailable'}
            pins={pinnedIds.map((id) => reportPages.find((page) => page.id === id)).filter(Boolean)
              .map((page) => ({ id: page.id, title: page.title }))} />}

          {route.name === 'home-classic' && <HomePage view={view} onNavigate={navigateFromHome}
            filterBar={filterBar}
            onOpenScope={openFilterDialog}
            onSelectCompany={selectCompanyScope}
            areas={orderedAreas.map((area) => ({ id: area.id, name: area.name, blurb: area.blurb }))}
            needsYouCount={needsYouCount}
            amountMode={amountMode}
            onAmountModeChange={setAmountMode}
            chartMode={chartMode}
            onChartModeChange={setChartMode}
            numberPreferences={numberPreferences} />}

          {route.name === 'compare' && <CompareCompaniesPage view={view}
            onNavigate={navigateFromHome}
            filterBar={filterBar}
            onOpenScope={openFilterDialog}
            onSelectCompany={selectCompanyScope}
            onBack={() => navigateTo({ name: 'home' }, true)}
            amountMode={amountMode}
            onAmountModeChange={setAmountMode}
            numberPreferences={numberPreferences}
            groupEur={groupEur}
            onGroupEurChange={chooseGroupEur} />}

          {route.name === 'favourites' && (FavouritesPage
            ? <FavouritesPage pages={registered} onNavigate={navigateById}
              pinnedIds={pinnedIds} onTogglePin={togglePinned}
              onFindReports={() => navigateById('reports')} />
            : <section className="page-panel panel favourites" aria-label="My favourites">
              <p className="eyebrow">Workspace</p>
              <h1>My favourites</h1>
              <p className="muted">Pinned and recently viewed reports connect with the reports library. Browse all
                reports to choose what to keep here.</p>
              <button type="button" className="button button-primary" onClick={() => navigateById('reports')}>Reports</button>
            </section>)}

          {route.name === 'downloads' && <section className="page-panel panel downloads-page" aria-label="Downloads">
            <p className="eyebrow">Workspace</p>
            <h1>Downloads</h1>
            <DownloadsContent downloads={downloads} onClear={() => setDownloads([])} treePages={treePages}
              onOpenReport={(pageId) => navigateById(pageId)} />
          </section>}

          {route.name === 'reports' && <ReportsLibrary pages={registered} areas={AREAS} upcoming={upcoming}
            onNavigate={navigateById} onSearch={openSearchPalette}
            pinnedIds={pinnedIds} onTogglePin={togglePinned} />}

          {route.name === 'needs' && <>{filterBar}<NeedsYouPage view={view} onNavigate={navigateById} roles={roles}
            groupEur={groupEur} onGroupEurChange={chooseGroupEur} numberPreferences={numberPreferences} /></>}

          {routeArea && <>{filterBar}<AreaPage areaId={routeArea.id} view={view} reports={areaReports}
            comingLater={areaComingLater} onNavigate={navigateById}
            favouriteIds={pinnedIds} onToggleFavourite={togglePinned}
            numberPreferences={numberPreferences} companies={companies ?? undefined}
            groupEur={groupEur} onGroupEurChange={chooseGroupEur}
            needsYou={needsYouPublished ? { count: needsYouPublished.count } : undefined} /></>}

          {route.name === 'settings' && <SettingsPage key={accessScopeKey} section={route.section} theme={theme}
            menuPosition={menuPosition} compactHeader={compactHeader} onTheme={setTheme}
            onMenuPosition={setMenuPosition} onCompactHeader={setCompactHeader}
            amountMode={amountMode} onAmountMode={setAmountMode}
            chartMode={chartMode} onChartMode={setChartMode}
            density={density} onDensity={setDensity}
            numberPreferences={numberPreferences}
            numberPreferencesScope={accessScope}
            onNumberPreferencesChange={updateNumberPreferences}
            onOpenScope={openScopePopover}
            accessRoles={roles} accessLoading={gateLoading}
            accessError={access.error ? access.error.message : null}
            onRetryAccess={loadAccess} />}

          {/* Admin routes render the hub only: no shell report-page heading, so
              the mounted admin page's own h1 is the only h1 on the screen.
              Non-admin pages keep the focusable shell heading (tabIndex -1
              plus reportHeadingRef) that library navigation focuses. */}
          {showAdminHub ? (
            <AdminHub pageId={selectedPage?.id ?? null} pagesById={pagesById} roles={roles}
              accessError={access.error} comingLater={adminUpcoming} onNavigate={navigateById} />
          ) : selectedPage && <div className="report-page" ref={reportPageRef}>{filterBar}<div className="report-page-heading"><div><p className="eyebrow">{pageEyebrow}</p>
            <div className="report-title-line">
              <h1 ref={reportHeadingRef} tabIndex={-1}>{selectedPage.title}</h1>
              {asOfPageId && <span className="report-asof" role="status">{datedText(reportAsOf) ?? (filterMeta.dateSemantics === 'data-load' ? 'Data loaded —' : 'As of —')}</span>}
            </div>
            {selectedTitleLine && <p className="report-title-definition muted">{selectedTitleLine}</p>}
            <p className="muted">{selectedPage.scopeFree ? 'Global reference · dashboard filters do not apply.' : view ? scopeLabel : selectedPage.scopeOptional ? 'Works without a company scope: the run panel and catalogue are not company data.' : 'Set a company scope to load this report.'}</p>
              <DataDates key={selectedPage.id} pageId={selectedPage.id} companies={view?.companies} /></div></div>
            <ReportTitleLineContext.Provider value={selectedTitleLine}>
            {PageComponent && (selectedPage.scopeFree || selectedPage.scopeOptional || view)
              ? <PageComponent key={`${selectedPage.id}-${scopeRun}`} view={selectedPage.scopeFree ? undefined : view} onNavigate={navigateById}
                routeTab={route.name === 'report' ? route.tab ?? null : null}
                routeSlice={route.name === 'report' ? route.slice ?? null : null}
                onRouteState={route.name === 'report' ? updateReportRoute : undefined}
                numberPreferences={numberPreferences} groupEur={groupEur} onGroupEurChange={chooseGroupEur} />
              : <div className="empty-state panel"><span className="empty-state-icon" aria-hidden="true">⌖</span><strong>Choose a scope to continue</strong><p>Select one or more company codes, or opt in to all companies, then open this report.</p>
                <button type="button" className="button button-primary" onClick={openScopePopover}>Choose scope</button></div>}
            </ReportTitleLineContext.Provider>
          </div>}

          {selectedUpcoming && <UpcomingPage entry={selectedUpcoming}
            backLabel={registered.find((page) => page.id === upcomingBack)?.title || NAV.find((item) => item.id === upcomingBack)?.label || (upcomingBack === 'home-classic' ? 'Home' : 'Reports')}
            onBack={() => navigateById(upcomingBack)} />}

          {isNotFound && <section className="page-panel panel not-found-panel">
            <p className="eyebrow">WORKSPACE</p><h1>Page not found</h1>
            <p className="muted">This page is not registered. Use Home to return to the dashboard.</p>
            <button type="button" className="button button-primary" onClick={() => navigateById('home')}>Home</button>
          </section>}

          <footer className="page-footer"><span>Jones One Dashboard</span><span>Read only · subject to reconciliation</span><span>{isNotFound ? 'Unknown page' : selectedPage?.scopeFree ? 'Global reference · no company scope' : selectedUpcoming ? 'Upcoming destination' : view ? `Scope: ${scopeLabel}` : 'No company scope selected'}</span></footer>
        </main>
      </div>

      {paletteOpen && <div className="palette-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setPaletteOpen(false); requestAnimationFrame(() => paletteOpenerRef.current?.focus()); } }}>
        <section ref={paletteRef} className="command-palette panel" role="dialog" aria-modal="true" aria-labelledby="palette-title">
          <h2 id="palette-title" className="visually-hidden">Search pages and actions</h2>
          <div className="palette-input"><span aria-hidden="true">⌕</span><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pages and actions…" aria-label="Search pages and actions" />
            <button className="icon-button" type="button" onClick={() => { setPaletteOpen(false); requestAnimationFrame(() => paletteOpenerRef.current?.focus()); }} aria-label="Close search">×</button></div>
          <div className="palette-results">{paletteResults.map((item) => <button key={item.key} type="button" onClick={item.action}>
            <span>{item.label}</span><small>{item.detail}</small><span aria-hidden="true">↵</span></button>)}</div>
          <div className="palette-hint"><kbd>↑</kbd><kbd>↓</kbd> to navigate <kbd>Esc</kbd> to close</div>
        </section>
      </div>}

      {profileOpen && (
        <Modal title="My workspace" onClose={() => setProfileOpen(false)} returnFocusRef={profileButtonRef}>
          <p className="muted">Connected workspace preferences, downloads and help.</p>
          {(access.identity?.shownName || access.identity?.role) && <p className="profile-who">
            {access.identity.shownName && <strong>{access.identity.shownName}</strong>}
            {access.identity.role && <span>{access.identity.role}</span>}
          </p>}
          <div className="profile-menu">
            <button type="button" className="item profile-item" onClick={() => {
              setProfileOpen(false);
              navigateTo({ name: 'settings', section: 'appearance' }, true);
            }}>
              <Icon name="tune" />
              <span>Settings<small>Display, appearance and home layout</small></span>
              <Icon name="right" />
            </button>
            <button type="button" className="item profile-item" onClick={() => {
              downloadsOpenerRef.current = profileButtonRef.current;
              setProfileOpen(false);
              setDownloadsOpen(true);
            }}>
              <Icon name="export" />
              <span>Downloads<small>Session history and reports with exports</small></span>
              <Icon name="right" />
            </button>
            <button type="button" className="item profile-item" onClick={() => {
              setProfileOpen(false);
              navigateById('information');
            }}>
              <Icon name="info" />
              <span>Information<small>Definitions, date rules and examples</small></span>
              <Icon name="right" />
            </button>
            {/* A plain link: the sign-out is a full page load that the app router answers. */}
            <a className="item profile-item" href="/do/logout">
              <Icon name="user" />
              <span>Sign out<small>End this session</small></span>
              <Icon name="right" />
            </a>
          </div>
        </Modal>
      )}

      {downloadsOpen && (
        <Modal title="Downloads" onClose={() => setDownloadsOpen(false)} returnFocusRef={downloadsOpenerRef}>
          <DownloadsContent downloads={downloads} onClear={() => setDownloads([])} treePages={treePages}
            onOpenReport={(pageId) => { setDownloadsOpen(false); navigateById(pageId); }} />
        </Modal>
      )}
    </div>
  );
}

export function start(pages) {
  // Install the same-origin OData guard before the first render so direct
  // fetch() callers on pages are covered too.
  installFetchGuard(window);
  createRoot(document.getElementById('app')).render(<App pages={pages} />);
}
