import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/access-admin/';
const PAGE_SIZE = 200;
const USERS_URL = `${SERVICE}Users?$orderby=user_id&$top=${PAGE_SIZE}&$count=true`;
const COMPANIES_URL = `${SERVICE}Companies?$orderby=user_id,company_code&$top=${PAGE_SIZE}&$count=true`;
const CHOICES_URL = 'odata/v4/companies/myCompanies()';
const ROLES = ['viewer', 'analyst', 'technical', 'admin'];

function nextPageUrl(page, baseUrl, loadedCount) {
  const nextLink = page?.['@odata.nextLink'];
  if (nextLink) return nextLink;
  const rawCount = page?.['@odata.count'];
  const count = rawCount === undefined || rawCount === null || rawCount === '' ? NaN : Number(rawCount);
  if (Number.isFinite(count)) return loadedCount < count ? `${baseUrl}&$skip=${loadedCount}` : null;
  return page?.value?.length === PAGE_SIZE ? `${baseUrl}&$skip=${loadedCount}` : null;
}

function serviceError(error) {
  if (error.status === 401) return 'Your sign-in may have expired. Sign in again, then retry.';
  if (error.status === 403) return 'The service declined access to this admin page. No changes were made.';
  return error.message || 'The service request failed.';
}

// An action refusal comes from the service rule that stopped the change (for
// example a self change, a non-named admin, or a company outside the admin's
// own grants). Keep that reason instead of replacing it with a page-level
// access message.
function actionError(error) {
  if (error.status === 401) return 'Your sign-in may have expired. Sign in again, then retry. No change was made.';
  if (error.status === 403) return error.refusalReason || 'The service refused the change. No change was made.';
  return error.message || 'The service refused the change. No change was made.';
}

async function read(url, signal) {
  const response = await fetch(url, { signal });
  let body;
  try { body = await response.json(); } catch { body = {}; }
  if (!response.ok) {
    throw Object.assign(new Error(body.error?.message || `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  if (!Array.isArray(body.value)) throw new Error('The service returned an invalid list.');
  return body;
}

function useDirectory() {
  const initial = {
    loading: true, loadingPage: null, error: null, users: [], companies: [], companyCodes: [],
    userPages: [USERS_URL], companyPages: [COMPANIES_URL], usersNext: null, companiesNext: null,
    usersComplete: false, companiesComplete: false,
  };
  const [state, setState] = useState(initial);
  const stateRef = useRef(initial);
  const generation = useRef(0);
  const controller = useRef(null);
  const mounted = useRef(false);
  const update = useCallback((change) => {
    const next = typeof change === 'function' ? change(stateRef.current) : change;
    stateRef.current = next;
    setState(next);
  }, []);
  const begin = () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    return { signal: next.signal, id: ++generation.current };
  };
  const current = (id, signal) => mounted.current && generation.current === id && !signal.aborted;

  const refresh = useCallback(async () => {
    if (!mounted.current) return null;
    const request = begin();
    const old = stateRef.current;
    update({ ...old, loading: true, loadingPage: null, error: null });
    try {
      const [userPages, companyPages, choices] = await Promise.all([
        Promise.all(old.userPages.map((url) => read(url, request.signal))),
        Promise.all(old.companyPages.map((url) => read(url, request.signal))),
        read(CHOICES_URL, request.signal),
      ]);
      if (!current(request.id, request.signal)) return null;
      const users = userPages.flatMap((page) => page.value);
      const companies = companyPages.flatMap((page) => page.value);
      const codes = [...new Set(choices.value.map((company) => company.code).filter((code) => typeof code === 'string'))].sort();
      const usersNext = nextPageUrl(userPages.at(-1), USERS_URL, users.length);
      const companiesNext = nextPageUrl(companyPages.at(-1), COMPANIES_URL, companies.length);
      update({
        ...stateRef.current, loading: false, loadingPage: null, error: null, users, companies, companyCodes: codes,
        usersNext, companiesNext, usersComplete: !usersNext, companiesComplete: !companiesNext,
      });
      return true;
    } catch (error) {
      if (!current(request.id, request.signal)) return null;
      update({ ...stateRef.current, loading: false, loadingPage: null, error });
      throw error;
    }
  }, [update]);

  const loadMore = useCallback(async (kind) => {
    const old = stateRef.current;
    const isUsers = kind === 'users';
    const url = isUsers ? old.usersNext : old.companiesNext;
    if (!url || old.loading || old.loadingPage) return;
    const request = begin();
    update({ ...old, loadingPage: kind, error: null });
    try {
      const page = await read(url, request.signal);
      if (!current(request.id, request.signal)) return;
      const latest = stateRef.current;
      const loadedCount = (isUsers ? latest.users : latest.companies).length + page.value.length;
      const nextUrl = nextPageUrl(page, isUsers ? USERS_URL : COMPANIES_URL, loadedCount);
      update({
        ...latest, loadingPage: null,
        users: isUsers ? [...latest.users, ...page.value] : latest.users,
        companies: isUsers ? latest.companies : [...latest.companies, ...page.value],
        userPages: isUsers ? [...latest.userPages, url] : latest.userPages,
        companyPages: isUsers ? latest.companyPages : [...latest.companyPages, url],
        usersNext: isUsers ? nextUrl : latest.usersNext,
        companiesNext: isUsers ? latest.companiesNext : nextUrl,
        usersComplete: isUsers ? !nextUrl : latest.usersComplete,
        companiesComplete: isUsers ? latest.companiesComplete : !nextUrl,
      });
    } catch (error) {
      if (!current(request.id, request.signal)) return;
      update({ ...stateRef.current, loadingPage: null, error });
    }
  }, [update]);

  useEffect(() => {
    mounted.current = true;
    refresh().catch(() => {});
    return () => {
      mounted.current = false;
      generation.current += 1;
      controller.current?.abort();
    };
  }, [refresh]);
  return { ...state, refresh, loadMore };
}

function UserCard({ user, assigned, codes, companiesComplete, companiesRefreshing, refreshStamp, onSaveUser, onSaveCompanies }) {
  const [role, setRole] = useState(user.role);
  const [enabled, setEnabled] = useState(user.enabled === true);
  const assignedKey = assigned.join('|');
  const [selected, setSelected] = useState(assigned);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const mounted = useRef(true);
  const assignedRef = useRef(assigned);
  useEffect(() => { setRole(user.role); setEnabled(user.enabled === true); }, [user.role, user.enabled]);
  useEffect(() => {
    const previous = assignedRef.current;
    setSelected((current) => {
      const added = current.filter((code) => !previous.includes(code));
      const removed = previous.filter((code) => !current.includes(code));
      return [...new Set([...assigned, ...added])].filter((code) => !removed.includes(code));
    });
    assignedRef.current = assigned;
  }, [assignedKey]);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (refreshStamp) setNotice((current) => current?.includes('could not be refreshed') ? 'The directory was refreshed; current values are shown.' : current);
  }, [refreshStamp]);
  const roleChanged = role !== user.role || enabled !== (user.enabled === true);
  const companiesChanged = selected.length !== assigned.length || selected.some((code) => !assigned.includes(code));
  const assignmentReady = companiesComplete && assigned.every((code) => codes.includes(code));
  const run = async (operation, label, action) => {
    if (busy) return;
    const report = (message) => { if (mounted.current) setNotice(message); };
    setBusy(operation); setError(null); setNotice(null);
    try { await action(report); }
    catch (failure) { if (mounted.current) setError(`Could not save ${label} for ${user.user_id}: ${actionError(failure)}`); }
    finally { if (mounted.current) setBusy(null); }
  };
  const saveUser = () => run('user', 'role and sign-in status', (report) => onSaveUser(user, {
    role, ...(enabled !== (user.enabled === true) ? { enabled } : {}),
  }, report));
  const saveCompanies = () => run('companies', 'company assignments', (report) =>
    onSaveCompanies(user, [...selected].sort(), report));

  const grantSummary = assigned.length === 1 ? '1 visible company grant' : `${assigned.length} visible company grants`;
  // The server marks a super admin, who sees every company with or without grant rows (decision 29).
  const everyCompany = user.enabled === true && user.all_companies === true;
  const effectiveAccess = everyCompany
    ? `${user.role} role · sign-in enabled · All companies (admin)`
    : !user.enabled
    ? `${user.role} role · sign-in disabled · no dashboard access until enabled · ${grantSummary}`
    : assigned.length === 0
      ? `${user.role} role · sign-in enabled · ${grantSummary}; no visible company access`
      : `${user.role} role · sign-in enabled · ${grantSummary}`;

  return <article className="card users-access-card" aria-label={`Access settings for ${user.user_id}`}>
    <header className="users-access-card-heading">
      <div><h3>{user.user_id}</h3><p>{user.enabled ? 'Sign-in enabled' : 'Sign-in disabled'}</p></div>
      <span className={`users-access-state ${user.enabled ? 'is-enabled' : 'is-disabled'}`}><span className={`dot ${user.enabled ? 'good' : 'warn'}`} aria-hidden="true" />{user.enabled ? 'Enabled' : 'Disabled'}</span>
    </header>
    <section className="users-access-summary" aria-label={`Effective access summary for ${user.user_id}`}>
      <h4>Effective access</h4>
      <p>{effectiveAccess}</p>
      {(roleChanged || companiesChanged) && (
        <p className="users-access-summary-pending">Unsaved edits: saved access is shown here until you save.</p>
      )}
    </section>
    <section className="users-access-editor" aria-label={`Role and sign-in status for ${user.user_id}`}>
      <label htmlFor={`role-${user.user_id}`}>Dashboard role</label>
      <select id={`role-${user.user_id}`} aria-label={`Role for ${user.user_id}`} value={role}
        disabled={!!busy} onChange={(event) => setRole(event.target.value)}>
        {ROLES.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      <label className="users-access-toggle"><input type="checkbox" aria-label={`Allow sign-in for ${user.user_id}`}
        checked={enabled} disabled={!!busy} onChange={(event) => setEnabled(event.target.checked)} />
        Allow this sign-in to use the dashboard
      </label>
      <button type="button" className="btn" disabled={!roleChanged || !!busy}
        aria-label={`Save role and sign-in status — ${user.user_id}`} onClick={saveUser}>
        {busy === 'user' ? 'Saving…' : 'Save role and sign-in status'}
      </button>
    </section>
    <section className="users-access-editor users-access-companies" aria-label={`Company access for ${user.user_id}`}>
      <h4>Visible company grants</h4>
      {everyCompany && <p>All companies (admin)</p>}
      {assigned.length ? <ul className="users-access-grants">{assigned.map((code) => <li key={code}>{code}</li>)}</ul>
        : !everyCompany && <p className="users-access-muted">No company grants are visible to this admin.</p>}
      {!companiesComplete && <p className="users-access-muted">More visible grants remain to load. Assignment changes stay disabled until all managed grants are loaded.</p>}
      {companiesRefreshing && <p role="status" className="users-access-muted">Company grants are refreshing. Save is disabled until the refreshed set is complete.</p>}
      {companiesComplete && !codes.length && <p className="users-access-muted">No company codes are available from your own company access.</p>}
      {codes.length > 0 && <fieldset className="users-access-choice-list" disabled={!assignmentReady || companiesRefreshing || !!busy}>
        <legend>Companies you can assign</legend>
        {codes.map((code) => <label key={code}>
          <input type="checkbox" aria-label={`Grant ${code} to ${user.user_id}`} checked={selected.includes(code)}
            onChange={() => setSelected((current) => current.includes(code) ? current.filter((value) => value !== code) : [...current, code])} />
          <span>{code}</span>
        </label>)}
      </fieldset>}
      <p className="users-access-muted">Saving replaces only the company grants visible to you; other memberships are left unchanged.</p>
      <button type="button" className="btn" disabled={!assignmentReady || companiesRefreshing || !codes.length || !companiesChanged || !!busy}
        aria-label={`Save company access — ${user.user_id}`} onClick={saveCompanies}>
        {busy === 'companies' ? 'Saving…' : 'Save company access'}
      </button>
    </section>
    {busy && <p role="status" className="users-access-feedback">Updating {user.user_id}…</p>}
    {notice && <p role="status" className="users-access-feedback">{notice}</p>}
    {error && <p role="alert" className="users-access-error">{error}</p>}
  </article>;
}

function AddUserForm({ users, complete, refreshStamp, onAdd }) {
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('viewer');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (refreshStamp) setNotice((current) => current?.includes('could not be refreshed') ? 'The directory was refreshed; current values are shown.' : current);
  }, [refreshStamp]);
  const existing = (candidate) => candidate.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const duplicate = users.some((user) => existing(String(user.user_id)) === existing(userId));
  const submit = async (event) => {
    event.preventDefault();
    if (!complete || !userId || duplicate || busy) return;
    const report = (message) => { if (mounted.current) setNotice(message); };
    setBusy(true); setError(null); setNotice(null);
    try {
      await onAdd({ user_id: userId, role, enabled }, report);
      if (mounted.current) setUserId('');
    } catch (failure) { if (mounted.current) setError(`Could not add dashboard access: ${actionError(failure)}`); }
    finally { if (mounted.current) setBusy(false); }
  };
  return <form className="card users-access-add" onSubmit={submit} aria-label="Add existing sign-in access">
    <div><h2>Add dashboard access</h2>
      <p>Enter an existing sign-in ID. This creates no identity and does not manage passwords.</p></div>
    {!complete && <p className="users-access-muted">Load all user pages before adding, so an existing entry is not changed by mistake.</p>}
    <label>Existing sign-in ID<input aria-label="Existing sign-in ID" value={userId} disabled={!complete || busy}
      onChange={(event) => setUserId(event.target.value)} required autoComplete="off" /></label>
    {duplicate && <p className="users-access-muted">This ID already has an access entry. Use its user card to make changes.</p>}
    <label>Initial dashboard role<select aria-label="Initial dashboard role" value={role} disabled={!complete || busy}
      onChange={(event) => setRole(event.target.value)}>{ROLES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
    <label className="users-access-toggle"><input type="checkbox" aria-label="Enable this sign-in" checked={enabled}
      disabled={!complete || busy} onChange={(event) => setEnabled(event.target.checked)} />Enable dashboard sign-in</label>
    <button type="submit" className="btn" disabled={!complete || !userId || duplicate || busy}>
      {busy ? 'Adding…' : 'Add existing sign-in'}</button>
    {notice && <p role="status" className="users-access-feedback">{notice}</p>}
    {error && <p role="alert" className="users-access-error">{error}</p>}
  </form>;
}

function Page() {
  const directory = useDirectory();
  const [search, setSearch] = useState('');
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [refreshStamp, setRefreshStamp] = useState(0);
  const companyByUser = useMemo(() => {
    const grouped = new Map();
    directory.companies.forEach(({ user_id, company_code }) => {
      grouped.set(user_id, [...(grouped.get(user_id) || []), company_code]);
    });
    for (const [id, rows] of grouped) grouped.set(id, [...new Set(rows)].sort());
    return grouped;
  }, [directory.companies]);
  const users = useMemo(() => directory.users.filter((user) =>
    String(user.user_id).toLowerCase().includes(search.toLowerCase())), [directory.users, search]);

  const refreshDirectory = async () => {
    setRefreshBusy(true);
    try { if (await directory.refresh()) setRefreshStamp((stamp) => stamp + 1); } catch {}
    finally { setRefreshBusy(false); }
  };
  const save = async (action, payload, label, report) => {
    await actionWithCsrf(SERVICE, `${SERVICE}${action}`, payload, { keepRefusalReason: true });
    report(`${label} succeeded. Refreshing the access directory…`);
    try {
      const refreshed = await directory.refresh();
      report(refreshed
        ? `${label} succeeded; the access directory was refreshed.`
        : `${label} succeeded; this refresh was superseded by a newer directory request.`);
    } catch (failure) {
      report(`${label} succeeded, but the directory could not be refreshed: ${serviceError(failure)}`);
    }
  };
  const saveUser = (user, changes, report) => save('setUser', { user_id: user.user_id, ...changes },
    `Role and sign-in status for ${user.user_id}`, report);
  const saveCompanies = (user, companies, report) => save('setCompanies', { user_id: user.user_id, companies },
    `Company access for ${user.user_id}`, report);
  const addUser = (payload, report) => save('setUser', payload, `Dashboard access for ${payload.user_id}`, report);

  return <><style>{styles}</style><section className="users-access-page" aria-label="Users & Access admin page">
    <header className="page-head users-access-head">
      <div>
        <p className="eyebrow">Admin</p>
        <h1>Users &amp; Access</h1>
        <p>Manage dashboard access for existing sign-in IDs.</p>
      </div>
    </header>
    <section className="panel users-access-intro" aria-label="Users and access notes">
      <p>Sign-in accounts and passwords are managed by the sign-in service, not here. This page changes only dashboard roles, sign-in availability, and company access. Company choices come from your own company access; the service keeps other memberships private.</p>
      <p>Role and company changes are saved separately. The service validates every change and returns any refusal here.</p>
    </section>
    <div className="panel users-access-toolbar">
      <div><h2>Users</h2><p>{directory.loading
        ? directory.users.length ? `Refreshing ${directory.users.length} loaded user rows…` : 'Loading user rows…'
        : `${directory.users.length} user rows loaded; this is not a directory total.`}</p></div>
      <button type="button" className="btn" disabled={directory.loading || refreshBusy} onClick={refreshDirectory}>
        {refreshBusy ? 'Refreshing…' : 'Refresh users and access'}
      </button>
    </div>
    {directory.loading && <p role="status" className="users-access-status">Loading users and company access…</p>}
    {directory.error && <p role="alert" className="users-access-error-panel">
      {directory.users.length || directory.companies.length ? 'Refresh failed. Showing the last successfully loaded data. ' : 'Users and access could not be loaded. '}
      {serviceError(directory.error)} <button type="button" className="btn" onClick={refreshDirectory}>Retry</button>
    </p>}
    {directory.usersNext && <p className="users-access-page-more" role="status">
      More user rows are available. <button type="button" className="btn" disabled={directory.loading || !!directory.loadingPage}
        onClick={() => directory.loadMore('users')}>{directory.loadingPage === 'users' ? 'Loading…' : 'Load next user page'}</button>
    </p>}
    {directory.companiesNext && <p className="users-access-page-more" role="status">
      More visible company grants are available. <button type="button" className="btn" disabled={directory.loading || !!directory.loadingPage}
        onClick={() => directory.loadMore('companies')}>{directory.loadingPage === 'companies' ? 'Loading…' : 'Load next company-grants page'}</button>
    </p>}
    {directory.loadingPage && <p role="status" className="users-access-status">Loading the next {directory.loadingPage === 'users' ? 'user' : 'company-grants'} page…</p>}
    <AddUserForm users={directory.users} complete={!directory.loading && directory.usersComplete && !directory.error} refreshStamp={refreshStamp} onAdd={addUser} />
    {!directory.loading && !directory.error && !directory.users.length && <p role="status" className="users-access-status">No dashboard access entries were returned.</p>}
    {directory.users.length > 0 && <>
      <label className="users-access-search">Search loaded users by sign-in ID
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search user ID" />
      </label>
      {search && users.length === 0 && <p role="status" className="users-access-status">No loaded user IDs match “{search}”.</p>}
      {!search && directory.usersNext && <p className="users-access-muted">Search covers rows loaded so far. Load more users to extend it.</p>}
      <div className="users-access-list">{users.map((user) => <UserCard key={user.user_id} user={user}
        assigned={companyByUser.get(user.user_id) || []} codes={directory.companyCodes}
        companiesComplete={directory.companiesComplete && !directory.error} companiesRefreshing={directory.loading} refreshStamp={refreshStamp}
        onSaveUser={saveUser} onSaveCompanies={saveCompanies} />)}</div>
    </>}
  </section></>;
}

export default { id: 'users-access', title: 'Users & Access', order: 110, area: null, kind: 'admin', Page };
