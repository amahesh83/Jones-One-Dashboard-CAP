// The shared shell discovers registered pages and keeps the user's selected scope on each page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { json } from './api.js';
import { AREAS, areaById, areaName } from './areas.js';
import { buildHash, hashForArea, parseHash } from './router.js';
import { CompanyPicker } from './scope.jsx';
import { upcoming, UpcomingBadge, UpcomingLinks, UpcomingPage } from './upcoming.jsx';

const NAV = [
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'needs', label: 'Needs you', icon: '◉' },
  { id: 'reports', label: 'Reports', icon: '▤' },
  { id: 'information', label: 'Information', icon: 'ⓘ' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

const orderedAreas = [...AREAS].sort((a, b) => a.order - b.order);
const RECENT_KEY = 'jod-recent-reports';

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

function App({ pages }) {
  const [companies, setCompanies] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [route, setRoute] = useState(() => {
    const parsed = parseHash(window.location.hash);
    return parsed.name === 'skip' ? { name: 'home' } : parsed;
  });
  const [upcomingBack, setUpcomingBack] = useState('reports');
  const [scopeRun, setScopeRun] = useState(0);
  const [theme, setTheme] = useState(() => localStorage.getItem('jod-theme') || 'light');
  const [menuPosition, setMenuPosition] = useState(() => localStorage.getItem('jod-menu') || 'left');
  const [compactHeader, setCompactHeader] = useState(() => localStorage.getItem('jod-header') === 'compact');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedAreas, setExpandedAreas] = useState(() => new Set());
  const [recentIds, setRecentIds] = useState(() => {
    const reportIds = new Set(pages.filter((page) => page.kind === 'report').map((page) => page.id));
    return loadRecentIds().filter((id) => reportIds.has(id));
  });
  const [areasReady, setAreasReady] = useState(false);
  const paletteRef = useRef(null);
  const paletteOpenerRef = useRef(null);
  const scopeButtonRef = useRef(null);
  const scopeControlRef = useRef(null);
  const scopePopoverRef = useRef(null);
  const scopeWasLoadingRef = useRef(false);
  const searchButtonRef = useRef(null);
  const mobileMenuButtonRef = useRef(null);
  const mainContentRef = useRef(null);
  const sidebarRef = useRef(null);
  const skipLinkRef = useRef(null);

  const registered = useMemo(() => [...pages].sort((a, b) => a.order - b.order), [pages]);
  const reportPages = registered.filter((page) => !page.scopeFree);
  const treePages = registered.filter((page) => page.kind === 'report');
  const firstAdmin = registered.find((page) => page.kind === 'admin');
  const routePageId = route.name === 'report' ? route.id
    : route.name === 'information' ? 'information'
      : route.name === 'admin' ? (route.id ?? firstAdmin?.id ?? null) : null;
  const foundPage = routePageId ? registered.find((page) => page.id === routePageId) : undefined;
  // Route ids are kind-checked: #/report/<admin-id> and #/admin/<report-id>
  // are not found, rather than rendering the page under the wrong route.
  const selectedPage = foundPage && (
    (route.name === 'report' && foundPage.kind !== 'admin')
    || (route.name === 'admin' && foundPage.kind === 'admin')
    || (route.name === 'information' && foundPage.id === 'information')
  ) ? foundPage : undefined;
  const routeArea = route.name === 'area' ? areaById.get(route.id) ?? null : null;
  const selectedUpcoming = route.name === 'upcoming' ? upcoming.find((entry) => entry.id === route.id) : undefined;
  const publicUpcoming = upcoming.filter((entry) => !entry.admin);
  const isNotFound = route.name === 'notFound'
    || (route.name === 'area' && !routeArea)
    || (route.name === 'report' && !selectedPage)
    || (route.name === 'admin' && !selectedPage)
    || (route.name === 'upcoming' && !selectedUpcoming);
  const showScope = !isNotFound && route.name !== 'area' && !selectedPage?.scopeFree && !selectedUpcoming;
  const currentAreaId = route.name === 'area' ? route.id
    : selectedPage?.kind === 'report' ? selectedPage.area : null;
  const pagesByArea = orderedAreas.map((area) => ({
    area,
    entries: treePages.filter((page) => page.area === area.id),
  }));
  const recentPages = recentIds
    .map((id) => treePages.find((page) => page.id === id))
    .filter(Boolean);
  const breadcrumbArea = route.name === 'report' && selectedPage?.kind === 'report' && areaName(selectedPage.area)
    ? { label: areaName(selectedPage.area), href: hashForArea(selectedPage.area) }
    : route.name === 'admin' && selectedPage ? { label: 'Admin', href: '#/admin' } : null;
  const crumbTitle = isNotFound ? 'Page not found'
    : routeArea?.name || selectedUpcoming?.title || selectedPage?.title
      || NAV.find((item) => item.id === route.name)?.label || 'Home';
  const pageEyebrow = selectedPage?.kind === 'admin' ? 'Admin'
    : selectedPage?.kind === 'report' ? areaName(selectedPage.area) ?? 'REPORT' : 'REFERENCE';

  useEffect(() => {
    json('odata/v4/companies/myCompanies()').then((result) => setCompanies(result.value), setError);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('jod-theme', theme);
  }, [theme]);

  useEffect(() => { localStorage.setItem('jod-menu', menuPosition); }, [menuPosition]);
  useEffect(() => { localStorage.setItem('jod-header', compactHeader ? 'compact' : 'regular'); }, [compactHeader]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash(window.location.hash);
      if (parsed.name === 'skip') return;
      setRoute(parsed);
      setPaletteOpen(false);
      setSearch('');
      setMenuOpen(false);
      setScopeOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // The area of the open area/report starts expanded; the interim areas page
  // reads every registered title from the rail, so it starts fully expanded.
  useEffect(() => {
    const targets = route.name === 'report' && route.id === 'areas'
      ? orderedAreas.map((area) => area.id)
      : currentAreaId ? [currentAreaId] : [];
    if (!targets.length) return;
    setExpandedAreas((previous) => (targets.every((id) => previous.has(id))
      ? previous
      : new Set([...previous, ...targets.filter((id) => areaById.has(id))])) );
  }, [route, currentAreaId]);

  // The interim areas page (removed in UI-6) scans the rendered rail for
  // registered titles during its first render, so mount it only once the
  // expanded rail is in the document.
  useEffect(() => {
    // Mount latch for this visit: once the expanded rail is ready, the
    // directory stays mounted even if the user collapses an area while on
    // it. Leaving the route resets the latch so the next visit waits for
    // the rail to expand again before its first render scans it.
    if (!(route.name === 'report' && route.id === 'areas')) {
      setAreasReady(false);
      return;
    }
    if (orderedAreas.every((area) => expandedAreas.has(area.id))) setAreasReady(true);
  }, [route, expandedAreas]);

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

  useEffect(() => {
    if (!menuOpen) return undefined;
    const frame = requestAnimationFrame(() => {
      const firstTreeControl = sidebarRef.current?.querySelector('.report-nav .area-toggle, .report-nav .area-name');
      (firstTreeControl || sidebarRef.current?.querySelector('.primary-nav .nav-link'))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen]);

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
      if (!scopeControlRef.current?.contains(event.target)) setScopeOpen(false);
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
        const options = [...document.querySelectorAll('.palette-results button')];
        if (options.length) {
          event.preventDefault();
          const current = options.indexOf(document.activeElement);
          const next = event.key === 'ArrowDown'
            ? (current + 1) % options.length
            : (current <= 0 ? options.length - 1 : current - 1);
          options[next].focus();
        }
      }
      if (menuOpen && event.key === 'Tab' && window.matchMedia('(max-width: 680px)').matches) {
        const controls = [...(sidebarRef.current?.querySelectorAll('button:not([disabled])') || [])]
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

  const toggleArea = (id) => setExpandedAreas((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  // Shim for existing onNavigate/upcoming/scope-apply/palette callers:
  // an id becomes its hash route (registered page, area, NAV item or upcoming).
  const navigateById = (id) => {
    const moveFocus = paletteOpen || menuOpen || route.name === 'upcoming';
    const destination = upcoming.find((entry) => entry.id === id);
    if (destination) {
      const parent = destination.admin ? destination.parent : destination.parent === 'reports' ? 'reports' : 'areas';
      const currentId = route.name === 'report' ? route.id
        : route.name === 'information' ? 'information'
          : route.name === 'admin' ? selectedPage?.id : route.name;
      setUpcomingBack(['areas', 'reports', 'settings', 'home'].includes(currentId) ? currentId
        : currentId === destination.parent && destination.admin ? currentId : parent);
      navigateTo({ name: 'upcoming', id }, true);
      return;
    }
    if (id === 'information') {
      navigateTo({ name: 'information' }, moveFocus);
      return;
    }
    const page = registered.find((candidate) => candidate.id === id);
    if (page) {
      navigateTo(page.kind === 'admin' ? { name: 'admin', id } : { name: 'report', id }, moveFocus);
      return;
    }
    if (id === 'home' || id === 'needs' || id === 'reports' || id === 'settings') {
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
  const openScopePopover = () => setScopeOpen(true);
  const closeScopePopover = (returnFocus = false) => {
    setScopeOpen(false);
    if (returnFocus) requestAnimationFrame(() => scopeButtonRef.current?.focus());
  };
  const applyScope = (next) => {
    setView(next);
    setScopeRun((run) => run + 1);
    setScopeOpen(false);
    if (!selectedPage && reportPages[0]) navigateById(reportPages[0].id);
    requestAnimationFrame(() => scopeButtonRef.current?.focus());
  };

  const scopeLabel = view ? `${view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ')}${view.from && view.to ? ` · ${view.from} to ${view.to}` : ''}` : 'No scope selected';
  const PageComponent = selectedPage?.Page;

  return (
    <div className={`app-shell menu-${menuPosition}${compactHeader ? ' compact-header' : ''}`}>
      <a ref={skipLinkRef} className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        mainContentRef.current?.focus();
      }}>Skip to content</a>
      <aside ref={sidebarRef} className={`sidebar${menuOpen ? ' menu-open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">J</span>
          <span className="brand-copy"><strong>Jones One</strong><small>DASHBOARD</small></span>
        </div>
        <nav className="primary-nav" aria-label="Primary">
          {NAV.map((item) => {
            const active = route.name === item.id
              || (item.id === 'information' && selectedPage?.id === 'information');
            return (
              <button key={item.id} className={`nav-link${active ? ' active' : ''}`}
                type="button" aria-label={item.label} onClick={() => navigateById(item.id)} aria-current={active ? 'page' : undefined}>
                <span className="nav-icon" aria-hidden="true">{item.icon}</span><span className="nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="sidebar-divider" />
        <div className="reports-label reports-by-area-label">
          <span>REPORTS BY AREA</span><span className="reports-count">{treePages.length}</span>
        </div>
        <nav className="report-nav" aria-label="Registered reports">
          {pagesByArea.map(({ area, entries }) => {
            const expanded = expandedAreas.has(area.id);
            const areaActive = (route.name === 'area' && route.id === area.id)
              || (selectedPage?.kind === 'report' && selectedPage.area === area.id);
            return (
              <div className="report-group" key={area.id}>
                <div className="area-row">
                  <button type="button" className="area-toggle" aria-expanded={expanded}
                    aria-controls={expanded && entries.length ? `area-reports-${area.id}` : undefined}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${area.name} reports`}
                    onClick={() => toggleArea(area.id)}>
                    <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                  </button>
                  <button type="button" className={`area-name${areaActive ? ' active' : ''}`}
                    aria-current={route.name === 'area' && route.id === area.id ? 'page' : undefined}
                    onClick={() => navigateById(area.id)}>
                    <span>{area.name}</span><span className="area-count" aria-hidden="true">{entries.length}</span>
                  </button>
                </div>
                {expanded && entries.length > 0 && (
                  <div className="area-reports" id={`area-reports-${area.id}`}>
                    {entries.map((page) => (
                      <button className={`report-link${route.name === 'report' && route.id === page.id ? ' active' : ''}`} type="button"
                        key={page.id} onClick={() => navigateById(page.id)}
                        aria-current={route.name === 'report' && route.id === page.id ? 'page' : undefined}>
                        <span>{page.title}</span><span className="availability-dot" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {registered.length === 0 && <p className="empty-nav">No reports are registered yet.</p>}
        </nav>
        {recentPages.length > 0 && (
          <div className="pinned-recent">
            <div className="reports-label pinned-recent-label">PINNED &amp; RECENT</div>
            <nav className="pinned-nav" aria-label="Pinned and recent reports">
              {recentPages.map((page) => (
                <button className={`report-link${route.name === 'report' && route.id === page.id ? ' active' : ''}`} type="button"
                  key={page.id} onClick={() => navigateById(page.id)}
                  aria-current={route.name === 'report' && route.id === page.id ? 'page' : undefined}>
                  <span>{page.title}</span><span className="availability-dot" aria-hidden="true" />
                </button>
              ))}
            </nav>
          </div>
        )}
        <div className="sidebar-foot"><span className="environment-dot" /> Development workspace<br />
          <small>Scope and data version appear on each report</small></div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button ref={mobileMenuButtonRef} className="icon-button mobile-menu-button" type="button" aria-label="Open navigation"
            aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          <div className="breadcrumbs">
            <span>Jones One</span>
            {breadcrumbArea && <><span aria-hidden="true">/</span><a className="breadcrumb-link" href={breadcrumbArea.href}>{breadcrumbArea.label}</a></>}
            <span aria-hidden="true">/</span><strong>{crumbTitle}</strong>
          </div>
          <div className="topbar-actions">
            {showScope && <div className="scope-control" ref={scopeControlRef}>
              <button ref={scopeButtonRef} className="button scope-summary" type="button" aria-expanded={scopeOpen}
                aria-controls="scope-popover" onClick={() => setScopeOpen(!scopeOpen)}>
                <span className={`scope-dot${view ? ' selected' : ''}`} />{scopeLabel}<span aria-hidden="true">⌄</span>
              </button>
              {scopeOpen && <div ref={scopePopoverRef} className="scope-popover panel" id="scope-popover" role="dialog" aria-label="Report scope" tabIndex={-1}>
                <div className="scope-popover-head"><div><p className="eyebrow">REPORT CONTROLS</p><h2>Choose your scope</h2>
                  <p className="muted">Choose company codes and, if needed, a complete posting date range. “All companies” is an explicit choice.</p></div>
                  <button type="button" className="icon-button" aria-label="Close scope controls" onClick={() => closeScopePopover(true)}>×</button></div>
                {error && <p role="alert" className="inline-error">{error.message}</p>}
                {companies ? <CompanyPicker companies={companies} view={view} onApply={applyScope} />
                  : !error && <p role="status" className="muted">Loading company codes…</p>}
              </div>}
            </div>}
            <button ref={searchButtonRef} className="button search-button" type="button" onClick={(event) => { paletteOpenerRef.current = event.currentTarget; setPaletteOpen(true); }}>
              <span aria-hidden="true">⌕</span> Search <kbd>Ctrl K</kbd>
            </button>
            <button className="icon-button" type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`} title="Change theme">
              <span aria-hidden="true">{theme === 'light' ? '☾' : '☀'}</span>
            </button>
          </div>
        </header>

        <main ref={mainContentRef} id="main-content" className="content" tabIndex={-1}>
          <div className="status-banner" role="note">
            <span className="banner-icon" aria-hidden="true">i</span>
            <p><strong>Unaudited management information</strong><span>Figures are for review until reconciled with SAP.</span></p>
            <span className="banner-tag">DEVELOPMENT</span>
          </div>

          {showScope && !scopeOpen && !view && <button className="scope-prompt panel" type="button" onClick={openScopePopover}>
            <span className="scope-prompt-icon" aria-hidden="true">⌖</span><span><strong>Set a company and date range</strong><small>Choose what each report will show. No scope is selected by default.</small></span>
            <span className="prompt-action">Choose scope →</span>
          </button>}

          {route.name === 'home' && <section className="welcome-panel">
            <div className="welcome-heading"><div><p className="eyebrow">PROCUREMENT · FINANCE · OPERATIONS</p><h1>Good work starts with a clear view.</h1>
              <p className="lead">Use the reports to follow purchasing and spend across your selected company codes.</p></div><span className="welcome-art" aria-hidden="true"><span /><span /><span /></span></div>
            <div className="welcome-footer"><span><i className="availability-dot" />{reportPages.length} registered report{reportPages.length === 1 ? '' : 's'}</span>
              <button className="button button-primary" type="button" onClick={() => navigateById(reportPages[0]?.id || 'reports')}>
                Open {reportPages[0]?.title || 'reports'} <span aria-hidden="true">→</span></button></div>
          </section>}

          {route.name === 'reports' && <section className="page-panel panel"><p className="eyebrow">REPORT LIBRARY</p><h1>Reports</h1>
            <p className="muted">Open a registered report or explore upcoming destinations.</p>
            <div className="report-cards">{reportPages.map((page) => <button key={page.id} type="button" className="report-card" onClick={() => navigateById(page.id)}>
              <span className="report-card-icon" aria-hidden="true">▤</span><span><strong>{page.title}</strong><small>Available · opens with the current scope</small></span><span aria-hidden="true">→</span>
            </button>)}</div>
            <details className="upcoming-directory"><summary>Upcoming reports</summary>
              <p className="muted">These destinations do not have published views yet.</p>
              <UpcomingLinks entries={publicUpcoming} onNavigate={navigateById} />
            </details>
          </section>}

          {route.name === 'needs' && <section className="page-panel panel">
            <p className="eyebrow">ACTION QUEUE</p><h1>Needs you</h1>
            <p><UpcomingBadge /></p><p>Scoped exception checks and their actions are not available yet. An empty queue cannot be confirmed.</p>
          </section>}

          {routeArea && <section className="page-panel panel area-overview">
            <p className="eyebrow">Area</p><h1>{routeArea.name}</h1>
            <p className="muted">{routeArea.blurb}</p>
            {pagesByArea.find((group) => group.area.id === routeArea.id)?.entries.length
              ? <div className="report-cards">
                {pagesByArea.find((group) => group.area.id === routeArea.id)?.entries.map((page) => (
                  <button key={page.id} type="button" className="report-card" onClick={() => navigateById(page.id)}>
                    <span className="report-card-icon" aria-hidden="true">▤</span><span><strong>{page.title}</strong><small>Available · opens with the current scope</small></span><span aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
              : <p className="muted">No reports are published in this area yet.</p>}
          </section>}

          {route.name === 'settings' && <section className="page-panel panel"><p className="eyebrow">YOUR WORKSPACE</p><h1>Settings</h1>
            <div className="settings-list"><label><span><strong>Theme</strong><small>Choose a light or dark appearance.</small></span><select aria-label="Theme" value={theme} onChange={(event) => setTheme(event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label>
              <label><span><strong>Menu position</strong><small>Place navigation beside the page or above it.</small></span><select aria-label="Menu position" value={menuPosition} onChange={(event) => setMenuPosition(event.target.value)}><option value="left">Left</option><option value="top">Top</option></select></label>
              <label><span><strong>Header size</strong><small>Choose a comfortable or compact workspace header.</small></span><select aria-label="Header size" value={compactHeader ? 'compact' : 'regular'} onChange={(event) => setCompactHeader(event.target.value === 'compact')}><option value="regular">Comfortable</option><option value="compact">Compact</option></select></label></div>
            <h2>Upcoming workspace options</h2>
            <UpcomingLinks entries={publicUpcoming.filter((entry) => entry.id === 'upcoming-layouts')} onNavigate={navigateById} />
          </section>}

          {selectedPage && <div className="report-page"><div className="report-page-heading"><div><p className="eyebrow">{pageEyebrow}</p>
            <h1>{selectedPage.title}</h1><p className="muted">{selectedPage.scopeFree ? 'Global reference · dashboard filters do not apply.' : view ? scopeLabel : selectedPage.scopeOptional ? 'Works without a company scope: the run panel and catalogue are not company data.' : 'Set a company scope to load this report.'}</p></div></div>
            {PageComponent && (selectedPage.scopeFree || selectedPage.scopeOptional || view)
              ? (selectedPage.id === 'areas' && !areasReady ? null
                : <PageComponent key={`${selectedPage.id}-${scopeRun}`} view={selectedPage.scopeFree ? undefined : view} onNavigate={navigateById} />)
              : <div className="empty-state panel"><span className="empty-state-icon" aria-hidden="true">⌖</span><strong>Choose a scope to continue</strong><p>Select one or more company codes, or opt in to all companies, then open this report.</p>
                <button type="button" className="button button-primary" onClick={openScopePopover}>Choose scope</button></div>}
          </div>}

          {selectedPage && view && route.name === 'admin' && ['admin-settings', 'data-feeds'].includes(selectedPage.id) && <section className="page-panel panel">
            <h2>Upcoming administration</h2>
            <UpcomingLinks entries={upcoming.filter((entry) => entry.parent === selectedPage.id)} onNavigate={navigateById} />
          </section>}

          {selectedUpcoming && <UpcomingPage entry={selectedUpcoming}
            backLabel={registered.find((page) => page.id === upcomingBack)?.title || NAV.find((item) => item.id === upcomingBack)?.label || 'Reports'}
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
          <div className="palette-results">{[
            ...NAV.map((item) => ({
              label: item.label,
              detail: 'Page',
              action: () => (item.id === 'settings'
                ? navigateTo({ name: 'settings', section: 'appearance' }, true)
                : navigateById(item.id)),
            })),
            ...orderedAreas.map((area) => ({
              label: area.name,
              detail: 'Area',
              action: () => navigateTo({ name: 'area', id: area.id }, true),
            })),
            ...treePages.map((page) => ({ label: page.title, detail: areaName(page.area) ?? 'Report', action: () => navigateById(page.id) })),
            ...registered.filter((page) => page.kind === 'admin').map((page) => ({ label: page.title, detail: 'Admin', action: () => navigateById(page.id) })),
            ...publicUpcoming.map((entry) => ({ label: entry.title, detail: 'Upcoming', action: () => navigateById(entry.id) })),
            { label: theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme', detail: 'Appearance', action: () => { setTheme(theme === 'light' ? 'dark' : 'light'); setPaletteOpen(false); } },
            ...(showScope ? [{ label: 'Choose report scope', detail: 'Company and dates', action: () => { openScopePopover(); setPaletteOpen(false); } }] : []),
          ].filter((item) => item.label.toLowerCase().includes(search.toLowerCase())).map((item) => <button key={`${item.detail}-${item.label}`} type="button" onClick={item.action}>
            <span>{item.label}</span><small>{item.detail}</small><span aria-hidden="true">↵</span></button>)}</div>
          <div className="palette-hint"><kbd>↑</kbd><kbd>↓</kbd> to navigate <kbd>Esc</kbd> to close</div>
        </section>
      </div>}
    </div>
  );
}

export function start(pages) {
  createRoot(document.getElementById('app')).render(<App pages={pages} />);
}
