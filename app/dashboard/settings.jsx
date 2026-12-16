// Settings: personal workspace sections (revamp plan 3.6).
//
// Wiring contract (main.jsx owns it):
//   <SettingsPage section theme menuPosition compactHeader
//     onTheme onMenuPosition onCompactHeader onOpenScope
//     accessRoles accessLoading accessError onRetryAccess />
//   - section: the router-validated settings section ('appearance', 'access',
//     'companies' or 'notifications') or null for bare #/settings. Null
//     renders Appearance and replaces the hash with #/settings/appearance
//     (replaceState, so no extra history entry is left for Back to trip on).
//     An unknown section also renders Appearance; the router already sends
//     unknown settings sections to notFound, so this is only a fallback for
//     standalone callers.
//   - theme / menuPosition / compactHeader: the shell appearance state, kept
//     in main.jsx with its localStorage persistence (jod-theme, jod-menu,
//     jod-header). onTheme(value), onMenuPosition(value) and
//     onCompactHeader(boolean) update it through the shell setters.
//   - onOpenScope(companyCode?): opens the shell scope UI. Today main.jsx
//     passes () => setScopeOpen(true) for the existing in-page scope panel;
//     the UI-4 scope popover will consume this same prop. Choosing a company
//     here never applies a scope by itself: it only opens that UI, and the
//     user still applies (or cancels) there.
//   - accessRoles / accessLoading / accessError / onRetryAccess: the shell's
//     single companies/myAccess() fetch (the UI-5 admin gate in main.jsx),
//     shared into the Access section. accessRoles is the settled roles array
//     (null while unchecked; [] for a 401/403-settled denial, which carries
//     no error), accessLoading is true while that fetch is in flight,
//     accessError is its failure message or null, and onRetryAccess refetches
//     through the shell. This page must not fetch myAccess() itself: the
//     shell already called it once at startup.
//
// The page owns the single <h1>Settings</h1>: the shell settings branch no
// longer renders its own heading, and on settings routes the shell scope
// panel heading is an h2, so Settings is the only h1 page-wide.
import { useEffect, useState } from 'react';
import { json } from './api.js';
import styles from './settings-styles.js';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'access', label: 'Access' },
  { id: 'companies', label: 'Company codes' },
  { id: 'notifications', label: 'Notifications' },
];

function companiesFrom(result) {
  if (!result || !Array.isArray(result.value)) {
    throw new Error('The service returned an invalid company list.');
  }
  return result.value
    .filter((company) => company && typeof company.code === 'string' && company.code !== '')
    .map((company) => ({
      code: company.code,
      name: typeof company.name === 'string' && company.name !== '' ? company.name : null,
    }));
}

// One service read with a retry nonce. A cancelled flag (not AbortSignal)
// because the shared json() helper takes no signal; the result is simply
// discarded after unmount or when a newer retry supersedes it.
function useServiceData(url, extract) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, data: null, error: null });
    json(url).then((result) => {
      if (cancelled) return;
      try {
        setState({ loading: false, data: extract(result), error: null });
      } catch (error) {
        setState({ loading: false, data: null, error });
      }
    }).catch((error) => {
      if (!cancelled) setState({ loading: false, data: null, error });
    });
    return () => { cancelled = true; };
    // extract is a module-level constant per section, stable across renders.
  }, [url, nonce]);
  return { ...state, retry: () => setNonce((value) => value + 1) };
}

function LoadError({ label, error, onRetry }) {
  return <div className="settings-error" role="alert">
    <p>{label} could not be loaded: {error.message}. </p>
    <button type="button" className="btn" onClick={onRetry}>Retry</button>
  </div>;
}

function AppearanceSection({ theme, menuPosition, compactHeader, onTheme, onMenuPosition, onCompactHeader }) {
  const choose = (setter, value) => { if (typeof setter === 'function') setter(value); };
  return <section className="card settings-card" aria-labelledby="settings-appearance-heading">
    <h2 id="settings-appearance-heading">Appearance</h2>
    <p className="settings-note">These choices apply to this workspace on this device.</p>
    <div className="settings-options">
      <label><span><strong>Theme</strong><small>Choose a light or dark appearance.</small></span>
        <select aria-label="Theme" value={theme} onChange={(event) => choose(onTheme, event.target.value)}>
          <option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
      <label><span><strong>Menu position</strong><small>Place navigation beside the page or above it.</small></span>
        <select aria-label="Menu position" value={menuPosition} onChange={(event) => choose(onMenuPosition, event.target.value)}>
          <option value="left">Left</option><option value="top">Top</option>
        </select></label>
      <label><span><strong>Header size</strong><small>Choose a comfortable or compact workspace header.</small></span>
        <select aria-label="Header size" value={compactHeader ? 'compact' : 'regular'}
          onChange={(event) => choose(onCompactHeader, event.target.value === 'compact')}>
          <option value="regular">Comfortable</option><option value="compact">Compact</option>
        </select></label>
    </div>
  </section>;
}

function AccessSection({ accessRoles = null, accessLoading = true, accessError = null, onRetryAccess }) {
  // Rendered from the shell's single myAccess() fetch; no fetch of our own.
  // accessError normally arrives as the failure message string (main.jsx
  // passes access.error.message); an error object is tolerated for
  // standalone callers, mirroring the Admin hub's accessError prop.
  const errorMessage = accessError ? String(accessError.message ?? accessError) : null;
  const roles = Array.isArray(accessRoles) ? accessRoles : null;
  // roles null means the shell fetch has not settled; an error settles it
  // too, so the alert (not the checking text) shows in that case.
  const loading = (Boolean(accessLoading) || roles === null) && !errorMessage;
  // Single period, as the UI-5 hub formats its alert: messages from the
  // service and the shell's malformed-roles error arrive without one, so
  // add it only when the message does not already end with one.
  const errorSentence = errorMessage && !errorMessage.endsWith('.') ? `${errorMessage}.` : errorMessage;
  const retry = () => { if (typeof onRetryAccess === 'function') onRetryAccess(); };
  return <section className="card settings-card" aria-labelledby="settings-access-heading">
    <h2 id="settings-access-heading">Access</h2>
    <p className="settings-note">Scope is enforced on cards, rows and exports on the server, for the
      companies and dates you select. These roles are read-only here.</p>
    {loading && <p role="status" className="settings-status">Checking your access…</p>}
    {errorMessage && <div className="settings-error" role="alert">
      <p>Your access could not be loaded: {errorSentence}</p>
      <button type="button" className="btn" onClick={retry}>Retry</button>
    </div>}
    {!loading && !errorMessage && roles !== null && (roles.length === 0
      ? // Settled with no roles: an empty 200 and a 401/403-settled denial
        // look identical here ([] and no error), so make no signed-in claim
        // and show no fake error alert or retry prompt.
        <p role="status" className="settings-status">No dashboard roles were returned for your sign-in.</p>
      : <>
        <p className="settings-note"><strong>Signed in — roles from your access.</strong></p>
        <ul className="settings-role-list" aria-label="Your dashboard roles">
          {roles.map((role, index) => <li key={`${role}-${index}`} className="settings-role">{String(role)}</li>)}
        </ul>
      </>)}
  </section>;
}

function CompaniesSection({ onOpenScope }) {
  const companies = useServiceData('odata/v4/companies/myCompanies()', companiesFrom);
  const openScope = (code) => { if (typeof onOpenScope === 'function') onOpenScope(code); };
  return <section className="card settings-card" aria-labelledby="settings-companies-heading">
    <h2 id="settings-companies-heading">Company codes</h2>
    <p className="settings-note">The company codes your access returns. Choosing one opens the scope
      controls; it does not apply a scope by itself.</p>
    {companies.loading && <p role="status" className="settings-status">Loading your company codes…</p>}
    {companies.error && <LoadError label="Your company codes" error={companies.error} onRetry={companies.retry} />}
    {!companies.loading && !companies.error && companies.data.length === 0 && (
      <p role="status" className="settings-status">No company codes were returned for your access.</p>
    )}
    {!companies.loading && !companies.error && companies.data.length > 0 && (
      <ul className="settings-company-list">
        {companies.data.map((company) => (
          <li key={company.code}>
            <button type="button" className="settings-company-row"
              aria-label={`${company.code}${company.name ? ` · ${company.name}` : ''} Open scope, use in report scope`}
              onClick={() => openScope(company.code)}>
              <span className="settings-company-label">
                <strong>{company.code}</strong>
                {company.name ? <span> · {company.name}</span> : null}
              </span>
              <span className="settings-company-action" aria-hidden="true">{' '}Open scope →</span>
            </button>
          </li>
        ))}
      </ul>
    )}
  </section>;
}

function NotificationsSection() {
  return <section className="card settings-card settings-notifications" aria-labelledby="settings-notifications-heading">
    <h2 id="settings-notifications-heading">Notifications</h2>
    <p><span className="badge settings-coming">Coming later</span></p>
    <p className="settings-note">Notification settings are not available yet, so there are no
      notification controls to change.</p>
  </section>;
}

export function SettingsPage({
  section = null,
  theme = 'light',
  menuPosition = 'left',
  compactHeader = false,
  onTheme,
  onMenuPosition,
  onCompactHeader,
  onOpenScope,
  accessRoles = null,
  accessLoading = true,
  accessError = null,
  onRetryAccess,
}) {
  const active = SECTIONS.some((item) => item.id === section) ? section : 'appearance';

  // Bare #/settings defaults to Appearance: name that section in the URL by
  // replacing the current history entry, so Back does not return to the bare
  // route and redirect again. replaceState fires no hashchange, and the
  // shell route (section null) already renders this same default section.
  useEffect(() => {
    if ((section === null || section === undefined) && typeof window !== 'undefined') {
      window.history.replaceState(null, '', '#/settings/appearance');
    }
  }, [section]);

  return <>
    <style>{styles}</style>
    <section className="settings-page" aria-label="Settings">
      <header className="page-head">
        <div>
          <p className="eyebrow">Your workspace</p>
          <h1>Settings</h1>
          <p>Appearance, your access and your company codes for this workspace.</p>
        </div>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <ul className="settings-nav-list">
            {SECTIONS.map((item) => (
              <li key={item.id}>
                <a className="settings-nav-link" href={`#/settings/${item.id}`}
                  aria-current={active === item.id ? 'page' : undefined}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="settings-main">
          {active === 'appearance' && <AppearanceSection theme={theme} menuPosition={menuPosition}
            compactHeader={compactHeader} onTheme={onTheme} onMenuPosition={onMenuPosition}
            onCompactHeader={onCompactHeader} />}
          {active === 'access' && <AccessSection accessRoles={accessRoles} accessLoading={accessLoading}
            accessError={accessError} onRetryAccess={onRetryAccess} />}
          {active === 'companies' && <CompaniesSection onOpenScope={onOpenScope} />}
          {active === 'notifications' && <NotificationsSection />}
        </div>
      </div>
    </section>
  </>;
}

export default SettingsPage;
