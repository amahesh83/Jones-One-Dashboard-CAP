// The shared shell discovers registered pages and keeps the user's selected scope on each page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { json } from './api.js';
import { areaName } from './areas.js';
import { upcoming, UpcomingBadge, UpcomingLinks, UpcomingPage } from './upcoming.jsx';

const NAV = [
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'areas', label: 'Business areas', icon: '◈' },
  { id: 'needs', label: 'Needs you', icon: '◉' },
  { id: 'reports', label: 'Reports', icon: '▤' },
  { id: 'information', label: 'Information', icon: 'ⓘ' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

function CompanyPicker({ companies, view, onApply }) {
  const [chosen, setChosen] = useState(view?.companies && view.companies !== 'all' ? view.companies.split(',') : []);
  const [all, setAll] = useState(view?.companies === 'all');
  const [from, setFrom] = useState(view?.from ?? '');
  const [to, setTo] = useState(view?.to ?? '');
  const toggle = (code) => setChosen((now) => (now.includes(code) ? now.filter((c) => c !== code) : [...now, code]));
  const submit = (event) => {
    event.preventDefault();
    onApply({ companies: all ? 'all' : chosen.join(','), from, to });
  };

  return (
    <form className="scope-form" onSubmit={submit} aria-label="Report scope">
      <fieldset className="company-options">
        <legend>Company codes</legend>
        <label className="scope-option all-option">
          <input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />
          <span>All companies I can access</span>
        </label>
        <div className="company-list">
          {companies.map((company) => (
            <label className="scope-option" key={company.code}>
              <input type="checkbox" disabled={all} checked={all || chosen.includes(company.code)}
                onChange={() => toggle(company.code)} />
              <span>{company.code}{company.name ? ` · ${company.name}` : ''}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="date-options">
        <legend>Posting date</legend>
        <label>From <input aria-label="Posted from" type="date" value={from}
          required={!!to} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To <input aria-label="Posted to" type="date" value={to}
          required={!!from} onChange={(event) => setTo(event.target.value)} /></label>
      </fieldset>
      <button className="button button-primary apply-scope" type="submit" disabled={!all && !chosen.length}>
        Show <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}

function App({ pages }) {
  const [companies, setCompanies] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState('home');
  const [upcomingBack, setUpcomingBack] = useState('reports');
  const [scopeRun, setScopeRun] = useState(0);
  const [theme, setTheme] = useState(() => localStorage.getItem('jod-theme') || 'light');
  const [menuPosition, setMenuPosition] = useState(() => localStorage.getItem('jod-menu') || 'left');
  const [compactHeader, setCompactHeader] = useState(() => localStorage.getItem('jod-header') === 'compact');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeOpen, setScopeOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const paletteRef = useRef(null);
  const paletteOpenerRef = useRef(null);
  const searchButtonRef = useRef(null);
  const mobileMenuButtonRef = useRef(null);
  const mainContentRef = useRef(null);
  const sidebarRef = useRef(null);
  const skipLinkRef = useRef(null);

  const registered = useMemo(() => [...pages].sort((a, b) => a.order - b.order), [pages]);
  const reportPages = registered.filter((page) => !page.scopeFree);
  const selectedPage = registered.find((page) => page.id === selected);
  const selectedUpcoming = upcoming.find((entry) => entry.id === selected);
  const publicUpcoming = upcoming.filter((entry) => !entry.admin);
  const pageGroups = reportPages.reduce((groups, page) => {
    const group = areaName(page.area) ?? 'Reports';
    groups[group] = [...(groups[group] || []), page];
    return groups;
  }, {});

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
    if (!menuOpen) return undefined;
    const frame = requestAnimationFrame(() => {
      const firstReport = sidebarRef.current?.querySelector('.report-link');
      (firstReport || sidebarRef.current?.querySelector('.primary-nav .nav-link'))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen]);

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
  }, [menuOpen, paletteOpen]);

  const navigate = (id) => {
    const destination = upcoming.find((entry) => entry.id === id);
    if (destination) {
      const parent = destination.admin ? destination.parent : destination.parent === 'reports' ? 'reports' : 'areas';
      setUpcomingBack(['areas', 'reports', 'settings', 'home'].includes(selected) ? selected
        : selected === destination.parent && destination.admin ? selected : parent);
    }
    const moveFocus = paletteOpen || menuOpen || !!selectedUpcoming || upcoming.some((entry) => entry.id === id);
    setSelected(id);
    setPaletteOpen(false);
    setSearch('');
    setMenuOpen(false);
    if (moveFocus) requestAnimationFrame(() => mainContentRef.current?.focus());
  };
  const scopeLabel = view ? `${view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ')}${view.from && view.to ? ` · ${view.from} to ${view.to}` : ''}` : 'No scope selected';
  const PageComponent = selectedPage?.Page;

  return (
    <div className={`app-shell menu-${menuPosition}${compactHeader ? ' compact-header' : ''}`}>
      <a ref={skipLinkRef} className="skip-link" href="#main-content">Skip to content</a>
      <aside ref={sidebarRef} className={`sidebar${menuOpen ? ' menu-open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">J</span>
          <span className="brand-copy"><strong>Jones One</strong><small>DASHBOARD</small></span>
        </div>
        <nav className="primary-nav" aria-label="Primary">
          {NAV.map((item) => (
            <button key={item.id} className={`nav-link${selected === item.id ? ' active' : ''}`}
              type="button" aria-label={item.label} onClick={() => navigate(item.id)} aria-current={selected === item.id ? 'page' : undefined}>
              <span className="nav-icon" aria-hidden="true">{item.icon}</span><span className="nav-label">{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-divider" />
        <div className="reports-label">REPORTS BY AREA</div>
        <nav className="report-nav" aria-label="Registered reports">
          {Object.entries(pageGroups).map(([group, entries]) => (
            <div className="report-group" key={group}>
              <span className="report-group-name">{group}</span>
              {entries.map((page) => (
                <button className={`report-link${selected === page.id ? ' active' : ''}`} type="button"
                  key={page.id} onClick={() => navigate(page.id)} aria-current={selected === page.id ? 'page' : undefined}>
                  <span>{page.title}</span><span className="availability-dot" aria-hidden="true" />
                </button>
              ))}
            </div>
          ))}
          {registered.length === 0 && <p className="empty-nav">No reports are registered yet.</p>}
        </nav>
        <div className="sidebar-foot"><span className="environment-dot" /> Development workspace<br />
          <small>Scope and data version appear on each report</small></div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button ref={mobileMenuButtonRef} className="icon-button mobile-menu-button" type="button" aria-label="Open navigation"
            aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          <div className="breadcrumbs"><span>Jones One Dashboard</span><span aria-hidden="true">/</span><strong>{selectedPage?.title || selectedUpcoming?.title || NAV.find((item) => item.id === selected)?.label || 'Home'}</strong></div>
          <div className="topbar-actions">
            {!selectedPage?.scopeFree && !selectedUpcoming && <button className="button scope-summary" type="button" aria-expanded={scopeOpen}
              aria-controls="scope-panel" onClick={() => setScopeOpen(!scopeOpen)}>
              <span className={`scope-dot${view ? ' selected' : ''}`} />{scopeLabel}<span aria-hidden="true">⌄</span>
            </button>}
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

          {scopeOpen && !selectedPage?.scopeFree && !selectedUpcoming && <section className="scope-panel panel" id="scope-panel" aria-labelledby="scope-heading">
            <div className="section-heading"><div><p className="eyebrow">REPORT CONTROLS</p><h1 id="scope-heading">Choose your scope</h1>
              <p className="muted">Choose company codes and, if needed, a complete posting date range. “All companies” is an explicit choice.</p></div>
              <button type="button" className="icon-button" aria-label="Close scope controls" onClick={() => setScopeOpen(false)}>×</button></div>
            {error && <p role="alert" className="inline-error">{error.message}</p>}
            {companies ? <CompanyPicker companies={companies} view={view} onApply={(next) => { setView(next); setScopeRun((run) => run + 1); setScopeOpen(false); if (!selectedPage && reportPages[0]) navigate(reportPages[0].id); }} />
              : !error && <p role="status" className="muted">Loading company codes…</p>}
          </section>}

          {!selectedPage?.scopeFree && !selectedUpcoming && !scopeOpen && !view && <button className="scope-prompt panel" type="button" onClick={() => setScopeOpen(true)}>
            <span className="scope-prompt-icon" aria-hidden="true">⌖</span><span><strong>Set a company and date range</strong><small>Choose what each report will show. No scope is selected by default.</small></span>
            <span className="prompt-action">Choose scope →</span>
          </button>}

          {selected === 'home' && <section className="welcome-panel">
            <div className="welcome-heading"><div><p className="eyebrow">PROCUREMENT · FINANCE · OPERATIONS</p><h1>Good work starts with a clear view.</h1>
              <p className="lead">Use the reports to follow purchasing and spend across your selected company codes.</p></div><span className="welcome-art" aria-hidden="true"><span /><span /><span /></span></div>
            <div className="welcome-footer"><span><i className="availability-dot" />{reportPages.length} registered report{reportPages.length === 1 ? '' : 's'}</span>
              <button className="button button-primary" type="button" onClick={() => navigate(reportPages[0]?.id || 'reports')}>
                Open {reportPages[0]?.title || 'reports'} <span aria-hidden="true">→</span></button></div>
          </section>}

          {selected === 'reports' && <section className="page-panel panel"><p className="eyebrow">REPORT LIBRARY</p><h1>Reports</h1>
            <p className="muted">Open a registered report or explore upcoming destinations.</p>
            <div className="report-cards">{reportPages.map((page) => <button key={page.id} type="button" className="report-card" onClick={() => navigate(page.id)}>
              <span className="report-card-icon" aria-hidden="true">▤</span><span><strong>{page.title}</strong><small>Available · opens with the current scope</small></span><span aria-hidden="true">→</span>
            </button>)}</div>
            <details className="upcoming-directory"><summary>Upcoming reports</summary>
              <p className="muted">These destinations do not have published views yet.</p>
              <UpcomingLinks entries={publicUpcoming} onNavigate={navigate} />
            </details>
          </section>}

          {selected === 'needs' && <section className="page-panel panel">
            <p className="eyebrow">ACTION QUEUE</p><h1>Needs you</h1>
            <p><UpcomingBadge /></p><p>Scoped exception checks and their actions are not available yet. An empty queue cannot be confirmed.</p>
          </section>}

          {!selectedPage && ['areas', 'information'].includes(selected) && <section className="page-panel panel">
            <p className="eyebrow">WORKSPACE</p><h1>{NAV.find((item) => item.id === selected)?.label}</h1>
            <p className="muted">This section will show its reports and actions when they are registered.</p>
          </section>}

          {selected === 'settings' && <section className="page-panel panel"><p className="eyebrow">YOUR WORKSPACE</p><h1>Settings</h1>
            <div className="settings-list"><label><span><strong>Theme</strong><small>Choose a light or dark appearance.</small></span><select aria-label="Theme" value={theme} onChange={(event) => setTheme(event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label>
              <label><span><strong>Menu position</strong><small>Place navigation beside the page or above it.</small></span><select aria-label="Menu position" value={menuPosition} onChange={(event) => setMenuPosition(event.target.value)}><option value="left">Left</option><option value="top">Top</option></select></label>
              <label><span><strong>Header size</strong><small>Choose a comfortable or compact workspace header.</small></span><select aria-label="Header size" value={compactHeader ? 'compact' : 'regular'} onChange={(event) => setCompactHeader(event.target.value === 'compact')}><option value="regular">Comfortable</option><option value="compact">Compact</option></select></label></div>
            <h2>Upcoming workspace options</h2>
            <UpcomingLinks entries={publicUpcoming.filter((entry) => entry.id === 'upcoming-layouts')} onNavigate={navigate} />
          </section>}

          {selectedPage && <div className="report-page"><div className="report-page-heading"><div><p className="eyebrow">{selectedPage.scopeFree ? 'REFERENCE' : Object.keys(pageGroups).find((group) => pageGroups[group].some((page) => page.id === selectedPage.id)) || 'REPORT'}</p>
            <h1>{selectedPage.title}</h1><p className="muted">{selectedPage.scopeFree ? 'Global reference · dashboard filters do not apply.' : view ? scopeLabel : selectedPage.scopeOptional ? 'Works without a company scope: the run panel and catalogue are not company data.' : 'Set a company scope to load this report.'}</p></div></div>
            {PageComponent && (selectedPage.scopeFree || selectedPage.scopeOptional || view) ? <PageComponent key={`${selectedPage.id}-${scopeRun}`} view={selectedPage.scopeFree ? undefined : view} onNavigate={navigate} /> : <div className="empty-state panel"><span className="empty-state-icon" aria-hidden="true">⌖</span><strong>Choose a scope to continue</strong><p>Select one or more company codes, or opt in to all companies, then open this report.</p>
              <button type="button" className="button button-primary" onClick={() => setScopeOpen(true)}>Choose scope</button></div>}
          </div>}

          {selectedPage && view && ['admin-settings', 'data-feeds'].includes(selectedPage.id) && <section className="page-panel panel">
            <h2>Upcoming administration</h2>
            <UpcomingLinks entries={upcoming.filter((entry) => entry.parent === selectedPage.id)} onNavigate={navigate} />
          </section>}

          {selectedUpcoming && <UpcomingPage entry={selectedUpcoming}
            backLabel={registered.find((page) => page.id === upcomingBack)?.title || NAV.find((item) => item.id === upcomingBack)?.label || 'Reports'}
            onBack={() => navigate(upcomingBack)} />}

          {!NAV.some((item) => item.id === selected) && !selectedPage && !selectedUpcoming && <section className="page-panel panel">
            <p className="eyebrow">WORKSPACE</p><h1>{selected}</h1><p className="muted">This page is not registered yet.</p>
          </section>}

          <footer className="page-footer"><span>Jones One Dashboard</span><span>Read only · subject to reconciliation</span><span>{selectedPage?.scopeFree ? 'Global reference · no company scope' : selectedUpcoming ? 'Upcoming destination' : view ? `Scope: ${scopeLabel}` : 'No company scope selected'}</span></footer>
        </main>
      </div>

      {paletteOpen && <div className="palette-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setPaletteOpen(false); requestAnimationFrame(() => paletteOpenerRef.current?.focus()); } }}>
        <section ref={paletteRef} className="command-palette panel" role="dialog" aria-modal="true" aria-labelledby="palette-title">
          <h2 id="palette-title" className="visually-hidden">Search pages and actions</h2>
          <div className="palette-input"><span aria-hidden="true">⌕</span><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pages and actions…" aria-label="Search pages and actions" />
            <button className="icon-button" type="button" onClick={() => { setPaletteOpen(false); requestAnimationFrame(() => paletteOpenerRef.current?.focus()); }} aria-label="Close search">×</button></div>
          <div className="palette-results">{[
            ...NAV.map((item) => ({ label: item.label, detail: 'Page', action: () => navigate(item.id) })),
            ...reportPages.map((page) => ({ label: page.title, detail: 'Report', action: () => navigate(page.id) })),
            ...publicUpcoming.map((entry) => ({ label: entry.title, detail: 'Upcoming', action: () => navigate(entry.id) })),
            { label: theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme', detail: 'Appearance', action: () => { setTheme(theme === 'light' ? 'dark' : 'light'); setPaletteOpen(false); } },
            ...(!selectedPage?.scopeFree && !selectedUpcoming ? [{ label: 'Choose report scope', detail: 'Company and dates', action: () => { setScopeOpen(true); setPaletteOpen(false); } }] : []),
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
