// The Admin hub (UI-5, plan 3.5): a left section list beside one content card.
//
// The gate source is companies/myAccess() (B4), resolved once by the shell. It
// replaces the feeds/settings probes the plan describes as Phase 1 (deviation
// recorded in the PR report). The server stays the only real gate: this only
// decides which sections the shell offers, and a denied deep link never mounts
// the page (the shell renders its not-found panel instead).
//
// Heading rule: a mounted admin page renders its own single h1, so the hub
// adds one only in its checking, error and no-access states, never beside a
// page. The shell likewise renders no report-page heading on admin routes.

// Data Feeds is Technical or Admin; every other admin page is Admin only.
// Unknown admin page ids fail closed to Admin only.
export function adminPageAllowed(pageId, roles) {
  if (!Array.isArray(roles)) return false;
  if (pageId === 'data-feeds') return roles.includes('DASH_Technical') || roles.includes('DASH_Admin');
  return roles.includes('DASH_Admin');
}

export function permittedAdminPages(pages, roles) {
  return (pages ?? []).filter((page) => page.kind === 'admin' && adminPageAllowed(page.id, roles));
}

function allPages(pagesById) {
  if (pagesById instanceof Map) return [...pagesById.values()];
  return Object.values(pagesById ?? {});
}

function pageOf(pagesById, pageId) {
  if (!pageId) return undefined;
  if (pagesById instanceof Map) return pagesById.get(pageId);
  return pagesById?.[pageId];
}

export default function AdminHub({ pageId, pagesById, roles, accessError = null, comingLater = [], onNavigate }) {
  const loading = !accessError && !Array.isArray(roles);
  const canSeeAdminPages = Array.isArray(roles) && roles.includes('DASH_Admin');
  const permitted = permittedAdminPages(allPages(pagesById), roles);
  const selected = pageOf(pagesById, pageId);
  const Page = !loading && !accessError && selected && adminPageAllowed(selected.id, roles) ? selected.Page : null;

  return (
    <div className="admin-hub">
      <nav className="admin-hub-nav panel" aria-label="Admin sections">
        <p className="eyebrow">Admin</p>
        {accessError && <p className="admin-hub-error">Admin access could not be checked. Admin pages are not shown until access can be checked.</p>}
        {loading && <p className="muted">Checking admin access…</p>}
        {!accessError && !loading && (
          <>
            <ul className="admin-hub-list">
              {permitted.map((page) => (
                <li key={page.id}>
                  <button type="button" className={page.id === pageId ? 'active' : undefined}
                    aria-current={page.id === pageId ? 'page' : undefined}
                    onClick={() => onNavigate(page.id)}>{page.title}</button>
                </li>
              ))}
            </ul>
            {canSeeAdminPages && comingLater.length > 0 && (
              <>
                <h2 className="admin-hub-subtitle">Coming later</h2>
                <ul className="admin-hub-list admin-hub-upcoming">
                  {comingLater.map((entry) => (
                    <li key={entry.id}>
                      <button type="button" onClick={() => onNavigate(entry.id)}>{entry.title}</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </nav>
      <div className="admin-hub-content panel">
        {accessError && (
          <>
            <h1>Admin</h1>
            <p className="admin-hub-error" role="alert">Admin access could not be checked: {accessError.message}. Admin pages are not shown until access can be checked.</p>
            <p className="muted">The server remains the only gate for every admin service.</p>
          </>
        )}
        {loading && (
          <>
            <h1>Admin</h1>
            <p className="muted" role="status">Checking admin access…</p>
          </>
        )}
        {!accessError && !loading && Page && (
          <>
            {selected.scopeOptional && <p className="muted admin-hub-scope-note">Works without a company scope: the run panel and catalogue are not company data.</p>}
            <Page key={selected.id} onNavigate={onNavigate} />
          </>
        )}
        {!accessError && !loading && !Page && (
          <>
            <h1>Admin</h1>
            <p className="muted">No admin pages are available for your signed-in roles.</p>
          </>
        )}
      </div>
    </div>
  );
}
