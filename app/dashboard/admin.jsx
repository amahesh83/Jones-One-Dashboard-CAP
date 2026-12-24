// The Admin hub (UI-5, plan 3.5): horizontal section navigation above the
// selected admin page, with the "Coming later" list kept for admins.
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
import { useRef } from 'react';
import AdminHome from './admin-home.jsx';
import { noStop } from './sentence.js';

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

// Target design tokens and type scale, scoped to the Admin workspace so the
// admin screens share the approved Jones One look without editing the shared
// stylesheet owned by the shell lane.
const adminStyles = `
.admin-hub {
  --ad-bg: #f4f6fa;
  --ad-paper: #ffffff;
  --ad-ink: #142340;
  --ad-sub: #556680;
  --ad-line: #e1e7f0;
  --ad-mist: #f0f4fb;
  --ad-blue: #295adc;
  --ad-teal: #008472;
  --ad-amber: #b35210;
  --ad-shade: #e8efff;
  --ad-danger: #b42318;
  --ad-shadow: 0 3px 7px #142c5104, 0 1px 2px #142c5105;
  --focus: #5993fa;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
  margin-top: 0;
  color: var(--ad-ink);
  font-family: Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}
:root[data-theme='dark'] .admin-hub {
  --ad-bg: #0b1425;
  --ad-paper: #121f35;
  --ad-ink: #f0f5ff;
  --ad-sub: #aabbd5;
  --ad-line: #293a55;
  --ad-mist: #1b2b46;
  --ad-blue: #8ab1ff;
  --ad-teal: #53dec4;
  --ad-amber: #ffb271;
  --ad-shade: #1c335c;
  --ad-danger: #ffb4ab;
  --ad-shadow: 0 3px 7px #05091745, 0 1px 2px #05091725;
  --focus: #88b6ff;
}
.admin-hub h1,
.admin-hub .admin-hub-content h1 {
  margin: 0;
  font-family: inherit;
  font-size: clamp(1.75rem, 2.5vw, 2.15rem);
  font-weight: 695;
  line-height: 1.2;
  letter-spacing: -.045em;
  color: var(--ad-ink);
}
.admin-hub h2,
.admin-hub .admin-hub-content h2 {
  margin: 0;
  font-family: inherit;
  font-size: 1.14rem;
  font-weight: 680;
  line-height: 1.35;
  letter-spacing: -.025em;
  color: var(--ad-ink);
}
.admin-hub h3 { margin: 0; font-family: inherit; font-size: 1rem; font-weight: 650; line-height: 1.35; color: var(--ad-ink); }
.admin-hub h4 { margin: 0; font-family: inherit; font-size: .92rem; font-weight: 650; color: var(--ad-ink); }
.admin-hub .muted { color: var(--ad-sub); font-size: .875rem; line-height: 1.55; }
.admin-hub .meta { color: var(--ad-sub); font-size: .8rem; }
.admin-hub .eyebrow {
  margin: 0 0 6px;
  color: var(--ad-blue);
  font-size: .77rem;
  font-weight: 650;
  letter-spacing: .09em;
  text-transform: uppercase;
}
.admin-hub .panel,
.admin-hub .card {
  background-color: var(--ad-paper);
  background-image: none;
  border: 1px solid var(--ad-line);
  border-radius: 17px;
  box-shadow: var(--ad-shadow);
  color: var(--ad-ink);
  transition: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
/* Admin tables are read-only: keep row text on the theme colour at once
   instead of the shared clickable-row colour transition. */
.admin-hub .data-table tbody tr { transition: none; }
.admin-hub .btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 41px;
  padding: 0 14px;
  border: 1px solid var(--ad-line);
  border-radius: 10px;
  background: var(--ad-paper);
  color: var(--ad-ink);
  box-shadow: var(--ad-shadow);
  font: inherit;
  font-size: .9rem;
  font-weight: 560;
  white-space: normal;
  cursor: pointer;
  transition: none;
}
.admin-hub .btn:hover { background: var(--ad-mist); color: var(--ad-blue); border-color: var(--ad-line); transform: none; }
.admin-hub .btn.primary { background: #285ae2; border-color: #285ae2; color: #ffffff; }
.admin-hub .btn.primary:hover { background: #194aca; border-color: #194aca; color: #ffffff; }
.admin-hub .btn:disabled,
.admin-hub .btn[aria-disabled='true'] { opacity: .48; cursor: not-allowed; }
.admin-hub .btn:focus-visible,
.admin-hub .admin-hub-tabs button:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
.admin-hub input:not([type='checkbox']):not([type='radio']),
.admin-hub select,
.admin-hub textarea {
  min-height: 41px;
  max-width: 100%;
  padding: 0 14px;
  border: 1px solid var(--ad-line);
  border-radius: 10px;
  background-color: var(--ad-paper);
  color: var(--ad-ink);
  box-shadow: var(--ad-shadow);
  font: inherit;
  font-size: .9rem;
}
.admin-hub textarea { padding: 10px 14px; }
.admin-hub select {
  appearance: none;
  padding-right: 32px;
  background-image: linear-gradient(45deg, transparent 50%, var(--ad-sub) 50%), linear-gradient(135deg, var(--ad-sub) 50%, transparent 50%);
  background-position: calc(100% - 16px) 52%, calc(100% - 11px) 52%;
  background-size: 5px 5px;
  background-repeat: no-repeat;
  font-weight: 560;
}
.admin-hub input::placeholder,
.admin-hub textarea::placeholder { color: var(--ad-sub); }
.admin-hub input[type='checkbox'] { width: 18px; height: 18px; accent-color: #2c66ed; flex: none; box-shadow: none; }
.admin-hub .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: currentColor; flex: none; }
.admin-hub .dot.good { color: var(--ad-teal); }
.admin-hub .dot.warn { color: var(--ad-amber); }
.admin-hub .dot.bad { color: var(--ad-danger); }
.admin-hub .adm-tag {
  display: inline-block;
  padding: 4px 9px;
  border-radius: 6px;
  color: var(--ad-sub);
  background: var(--ad-mist);
  font-size: .8rem;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
}
.admin-hub .adm-tag.good { color: var(--ad-teal); background: var(--ad-paper); border: 1px solid color-mix(in srgb, var(--ad-teal) 30%, var(--ad-paper)); }
.admin-hub .adm-tag.warn { color: var(--ad-amber); background: var(--ad-paper); border: 1px solid color-mix(in srgb, var(--ad-amber) 30%, var(--ad-paper)); }

.admin-hub-top { display: grid; gap: 8px; min-width: 0; }
.admin-hub-kicker { margin: 0; color: var(--ad-blue); font-size: .77rem; font-weight: 650; letter-spacing: .09em; text-transform: uppercase; }
.admin-hub-band {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 9px 13px;
  border-radius: 10px;
  background: var(--ad-shade);
  color: var(--ad-blue);
  font-size: .83rem;
  font-weight: 600;
}
.admin-hub-band small { color: var(--ad-sub); font-size: .8rem; font-weight: 400; }
.admin-hub-nav { display: grid; gap: 12px; min-width: 0; padding: 0; }
.admin-hub-tabs {
  display: flex;
  align-items: center;
  gap: 3px;
  width: fit-content;
  max-width: 100%;
  padding: 4px;
  border-radius: 10px;
  background: var(--ad-mist);
  overflow-x: auto;
  scrollbar-width: thin;
}
.admin-hub-tabs button {
  border: 0;
  border-radius: 7px;
  padding: 7px 13px;
  min-height: 34px;
  background: transparent;
  color: var(--ad-sub);
  font: inherit;
  font-size: .88rem;
  font-weight: 560;
  white-space: nowrap;
  cursor: pointer;
  transition: none;
}
.admin-hub-tabs button:hover { color: var(--ad-ink); }
.admin-hub-tabs button.active { background: var(--ad-paper); color: var(--ad-blue); box-shadow: 0 1px 4px #152b5118; font-weight: 650; }
.admin-hub-tools {
  display: grid;
  gap: 8px;
  padding: 14px 16px;
  border: 1px solid var(--ad-line);
  border-radius: 13px;
  background: var(--ad-paper);
  box-shadow: var(--ad-shadow);
}
.admin-hub-subtitle {
  margin: 0;
  color: var(--ad-sub);
  font-size: .77rem;
  font-weight: 650;
  letter-spacing: .09em;
  text-transform: uppercase;
}
.admin-hub-list { display: flex; flex-wrap: wrap; gap: 6px 8px; margin: 0; padding: 0; list-style: none; }
.admin-hub-list button {
  display: inline-flex;
  align-items: center;
  width: auto;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--ad-line);
  border-radius: 9px;
  background: var(--ad-paper);
  color: var(--ad-ink);
  font: inherit;
  font-size: .86rem;
  font-weight: 560;
  text-align: left;
  cursor: pointer;
  transition: none;
}
.admin-hub-list button:hover { background: var(--ad-mist); color: var(--ad-blue); }
.admin-hub .admin-hub-list button:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
.admin-hub-content { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 0; }
.admin-hub .admin-hub-content { padding: 0; }
.admin-hub-content > p { margin-bottom: 0; }
.admin-hub-scope-note {
  margin: 0;
  padding: 9px 13px;
  border-radius: 10px;
  background: var(--ad-shade);
  color: var(--ad-blue);
  font-size: .83rem;
  line-height: 1.45;
}
.admin-hub-message { display: grid; gap: 8px; padding: 21px 23px; }
.admin-hub-message p { margin: 0; }
.admin-hub-message .admin-hub-error { color: var(--ad-danger); font-size: .9rem; line-height: 1.5; }
.admin-hub-error { color: var(--ad-danger); font-size: .9rem; line-height: 1.5; margin: 0; }
@media (max-width: 630px) {
  .admin-hub { gap: 13px; }
  .admin-hub-tabs { width: 100%; }
  .admin-hub-message { padding: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-hub .btn, .admin-hub-tabs button { transition: none !important; }
}
`;

const ADMIN_ORDER = ['admin-rules', 'data-feeds', 'snapshots', 'admin-settings', 'users-access'];

export default function AdminHub({ pageId, pagesById, roles, accessError = null, comingLater = [], onNavigate }) {
  const loading = !accessError && !Array.isArray(roles);
  const canSeeAdminPages = Array.isArray(roles) && roles.includes('DASH_Admin');
  const permitted = permittedAdminPages(allPages(pagesById), roles).sort((a, b) => {
    const ai = ADMIN_ORDER.indexOf(a.id);
    const bi = ADMIN_ORDER.indexOf(b.id);
    return (ai < 0 ? ADMIN_ORDER.length : ai) - (bi < 0 ? ADMIN_ORDER.length : bi)
      || (a.order ?? 0) - (b.order ?? 0)
      || String(a.title).localeCompare(String(b.title));
  });
  const isLanding = !pageId;
  const selected = pageOf(pagesById, pageId);
  const Page = !loading && !accessError && selected && adminPageAllowed(selected.id, roles) ? selected.Page : null;
  const showLanding = !loading && !accessError && isLanding && permitted.length > 0;
  const showHubNav = loading || Boolean(accessError) || !isLanding || (!showLanding && permitted.length === 0);
  const tabRefs = useRef([]);
  const activeIndex = permitted.findIndex((page) => page.id === pageId);
  const tabStop = activeIndex >= 0 ? activeIndex : 0;

  // Roving tab order: the active section is the one Tab lands on; arrow keys
  // move between the other sections without pressing every one on the way.
  function onTabKeyDown(event, index) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % permitted.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + permitted.length) % permitted.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = permitted.length - 1;
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="admin-hub">
      <style>{adminStyles}</style>
      <div className="admin-hub-top">
        <p className="admin-hub-kicker">Administration</p>
        <div className="admin-hub-band">
          <span>Global administration</span>
          <small>Run data, snapshots, settings and access are global; company and date selections do not apply.</small>
        </div>
      </div>
      {showHubNav && (
        <nav className="admin-hub-nav" aria-label="Admin sections">
          {accessError && <p className="admin-hub-error">Admin access could not be checked. Admin pages are not shown until access can be checked.</p>}
          {loading && <p className="muted">Checking admin access…</p>}
          {!accessError && !loading && !isLanding && (
            <>
              <div className="admin-hub-tabs">
                {permitted.map((page, index) => (
                  <button
                    key={page.id}
                    ref={(element) => { tabRefs.current[index] = element; }}
                    type="button"
                    className={page.id === pageId ? 'active' : undefined}
                    aria-current={page.id === pageId ? 'page' : undefined}
                    tabIndex={index === tabStop ? 0 : -1}
                    onKeyDown={(event) => onTabKeyDown(event, index)}
                    onClick={() => onNavigate(page.id)}
                  >{page.title}</button>
                ))}
              </div>
            </>
          )}
        </nav>
      )}
      <div className="admin-hub-content">
        {accessError && (
          <section className="panel admin-hub-message">
            <h1>Admin</h1>
            <p className="admin-hub-error" role="alert">Admin access could not be checked: {noStop(accessError.message)}. Admin pages are not shown until access can be checked.</p>
            <p className="muted">The server remains the only gate for every admin service.</p>
          </section>
        )}
        {loading && (
          <section className="panel admin-hub-message">
            <h1>Admin</h1>
            <p className="muted" role="status">Checking admin access…</p>
          </section>
        )}
        {showLanding && (
          <AdminHome
            roles={roles}
            comingLater={canSeeAdminPages ? comingLater : []}
            onNavigate={onNavigate}
          />
        )}
        {!accessError && !loading && !isLanding && Page && (
          <>
            {selected.scopeOptional && <p className="muted admin-hub-scope-note">Works without a company scope: the run panel and catalogue are not company data.</p>}
            <Page key={selected.id} onNavigate={onNavigate} />
          </>
        )}
        {!accessError && !loading && !Page && !showLanding && (
          <section className="panel admin-hub-message">
            <h1>Admin</h1>
            <p className="muted">No admin pages are available for your signed-in roles.</p>
          </section>
        )}
      </div>
      {/* Below the page, so that what does not exist yet never comes before the page itself. */}
      {!accessError && !loading && !isLanding && canSeeAdminPages && comingLater.length > 0 && (
        <section className="admin-hub-tools" aria-label="Additional tools">
          <h2 className="admin-hub-subtitle">Coming later</h2>
          <ul className="admin-hub-list admin-hub-upcoming">
            {comingLater.map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => onNavigate(entry.id)}>{entry.title}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
