// Settings / Preferences: personal workspace sections (revamp plan 3.6 and the Jones One
// Preferences target).
//
// Wiring contract (main.jsx owns the shared shell props; the integration workstream wires
// the optional display preferences globally):
//   <SettingsPage section theme menuPosition compactHeader
//     onTheme onMenuPosition onCompactHeader onOpenScope
//     accessRoles accessLoading accessError onRetryAccess
//     amountMode chartMode density onAmountMode onChartMode onDensity />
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
//     onCompactHeader(boolean) update it through the shell setters. The menu
//     option labels are the target Side/Top wording; the stored values stay
//     left/top so existing stored preferences keep working. This shell wiring
//     already applies immediately and persists across reloads.
//   - amountMode ('compact' | 'exact'), chartMode ('line' | 'bars') and density
//     ('relaxed' | 'compact'): optional controlled props with optional
//     callbacks. When not supplied the section reads and writes the device
//     keys jod-amount-mode, jod-chart-mode and jod-density and mirrors
//     data-amount-mode, data-chart-mode and data-dense on <html>.
//     Implemented inside this slice: Spacing (jod-density) visibly compacts
//     Preferences, All reports/My favourites and the Action centre as soon as
//     it is chosen and after reload (library.jsx/needs.jsx read the same key).
//     main.jsx passes amountMode/onAmountMode, chartMode/onChartMode and
//     density/onDensity so the shell and report screens apply these choices:
//       * Amounts: report/chart components format figures compact vs exact
//         from exact decimal strings (never JS Number; exact tooltip and
//         table alternative).
//       * Charts: chart components choose line or bars where both are
//         supported.
//       * Spacing: the shell sets data-dense on <html> from jod-density at
//         startup so shared shell panels and report screens use the same
//         compact spacing. Standalone callers that omit these props keep the
//         "saved on this device; ... once the shared shell connects" wording.
//     Restore display defaults resets theme, amounts, charts, spacing, header
//     and menu to light/compact/line/relaxed/comfortable/Side.
//   - onOpenScope(companyCode?): opens the shell scope UI. main.jsx passes
//     () => setScopeOpen(true), which opens the shell scope popover (UI-4);
//     this page consumes that settled prop. Choosing a company here never
//     applies a scope by itself: it only opens that UI, and the user still
//     applies (or cancels) there.
//   - accessRoles / accessLoading / accessError / onRetryAccess: the shell's
//     single companies/myAccess() fetch (the UI-5 admin gate in main.jsx),
//     shared into the Access section. accessRoles is the settled roles array
//     (null while unchecked; [] for a 401/403-settled denial, which carries
//     no error), accessLoading is true while that fetch is in flight,
//     accessError is its failure message or null, and onRetryAccess refetches
//     through the shell. This page must not fetch myAccess() itself: the
//     shell already called it once at startup.
//   - Numbers & Currency (Appearance -> Numbers & Currency card):
//       numberPreferencesScope: { user, workspace } (or userKey/workspaceKey
//         props) identifies the signed-in user and workspace. Both are needed
//         to persist under jod-number-format:v1:<workspace>:<user>; without
//         them Save applies in the tab only and never stores a shared key.
//         No hostname or window location fallback is used for workspace scope.
//       numberPreferences: optional applied preferences object (controlled).
//         When omitted the component reads the scoped versioned payload
//         (migrating legacy jod-amount-mode once) and keeps its own applied
//         state. Fields: grouping, decimalPlaces, display, currencyDisplay,
//         negativeStyle, percentDigits.
//       onNumberPreferencesChange(next): called after Save with the validated
//         preferences. Save also writes storage (when scoped) and calls
//         notifyNumberPreferencesChanged so subscribed screens update without
//         refetching; other tabs receive the normal storage event.
//     Draft preview changes immediately; Cancel/Escape restores applied
//     (Escape inside a native select closes its list without cancelling);
//     Reset shows defaults pending Save. Existing theme/menu/header/amount/
//     chart/density preferences above stay unchanged.
//     main.jsx wires these props (maintained scope from myAccess userKey and
//     workspaceKey, controlled applied preferences and subscriber updates) and
//     passes the same applied preferences to Home, Compare, Area and report
//     pages, so Save applies across the open app without refetching. Standalone
//     callers may omit them; this card then reads and writes storage itself.
//
// The page owns the single <h1>Settings</h1>: the shell settings branch no
// longer renders its own heading, and on settings routes the shell scope
// panel heading is an h2, so Settings is the only h1 page-wide.
import { useEffect, useState } from 'react';
import { json } from './api.js';
import { entries, entryFor } from './registry.js';
import { DEFAULT_ORDER, clearOrder, loadOrder, moveSection, saveOrder } from './home-layout.js';
import {
  PINNED_REPORTS_KEY, REPORT_QUESTIONS, loadPinnedIds, notifyPinnedReportsChanged,
  savePinnedIds, subscribePinnedReports, togglePinnedId,
} from './library.jsx';
import { DECIMAL_PLACE_OPTIONS, numberFormatPreview } from './number-format.js';
import {
  NUMBER_PREFERENCES_DEFAULTS, inspectAppliedNumberPreferences, normalizeNumberPreferences,
  numberPreferencesFromStorageEvent, resolveNumberPreferenceScope, saveNumberPreferences,
  shouldCancelNumberDraftOnEscape, subscribeNumberPreferences,
} from './preferences.js';
import styles from './settings-styles.js';
import { noStop } from './sentence.js';
import { roleWord } from './identity.js';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'access', label: 'Access' },
  { id: 'companies', label: 'Company codes' },
  { id: 'notifications', label: 'Notifications' },
];

export const PREFERENCE_KEYS = Object.freeze({
  theme: 'jod-theme',
  menu: 'jod-menu',
  header: 'jod-header',
  amountMode: 'jod-amount-mode',
  chartMode: 'jod-chart-mode',
  density: 'jod-density',
});

const HOME_SECTION_LABELS = {
  figures: 'Key figures',
  insights: 'Trends and breakdowns',
  attention: 'Needs You',
  areas: 'Business areas',
};

const REPORT_PAGE_IDS = entries.filter((entry) => entry.kind === 'report').map((entry) => entry.id);

function browserStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function homeOrderStorageKey() {
  try {
    const host = window.location?.hostname;
    return `jones-one:v3:home-order:${typeof host === 'string' && host ? host : 'local'}`;
  } catch {
    return 'jones-one:v3:home-order:local';
  }
}

function readChoice(storage, key, allowed, fallback) {
  if (!storage || typeof storage.getItem !== 'function') return fallback;
  try {
    const stored = storage.getItem(key);
    return allowed.includes(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

function usePreference(controlledValue, onControlledChange, key, allowed, fallback) {
  const [localValue, setLocalValue] = useState(() => readChoice(browserStorage(), key, allowed, fallback));
  const value = allowed.includes(controlledValue) ? controlledValue : localValue;
  const choose = (next) => {
    if (!allowed.includes(next)) return;
    setLocalValue(next);
    if (typeof onControlledChange === 'function') onControlledChange(next);
    try {
      const storage = browserStorage();
      if (storage) storage.setItem(key, next);
    } catch {
      // Display preferences are a convenience only; storage may be unavailable.
    }
  };
  return [value, choose];
}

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
    <p>{label} could not be loaded: {noStop(error.message)}. </p>
    <button type="button" className="btn" onClick={onRetry}>Retry</button>
  </div>;
}

function SegmentedControl({ label, value, options, onChange }) {
  return <div className="settings-seg" role="group" aria-label={label}>
    {options.map((option) => {
      const active = value === option.value;
      return <button type="button" key={option.value}
        className={`settings-seg-button${active ? ' active' : ''}`}
        aria-pressed={active}
        onClick={() => onChange(option.value)}>{option.label}</button>;
    })}
  </div>;
}

function AppearanceSection({
  theme, menuPosition, compactHeader, onTheme, onMenuPosition, onCompactHeader,
  amountMode, chartMode, density, onAmountMode, onChartMode, onDensity,
  amountModeWired, chartModeWired, onRestoreDefaults, restoreStatus,
}) {
  const choose = (setter, value) => { if (typeof setter === 'function') setter(value); };
  return <section className="card settings-card" aria-labelledby="settings-appearance-heading">
    <h2 id="settings-appearance-heading">Appearance</h2>
    <p className="settings-note">These choices apply to this workspace on this device.</p>
    <div className="settings-options">
      <label><span><strong>Theme</strong><small>Choose a light or dark appearance. Applies immediately and is remembered on this device.</small></span>
        <select aria-label="Theme" value={theme} onChange={(event) => choose(onTheme, event.target.value)}>
          <option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
      <div className="settings-option-row">
        <span><strong>Amounts</strong><small>Show compact figures or exact returned amounts.{amountModeWired
          ? ' Home and Compare companies apply this choice.'
          : ' Saved on this device; report figures apply it once the shared shell connects this preference.'}</small></span>
        <SegmentedControl label="Amounts" value={amountMode} onChange={onAmountMode}
          options={[{ value: 'compact', label: 'Compact' }, { value: 'exact', label: 'Exact' }]} />
      </div>
      <div className="settings-option-row">
        <span><strong>Charts</strong><small>Choose lines or bars.{chartModeWired
          ? ' Home applies this choice.'
          : ' Saved on this device; charts apply it once the shared shell connects this preference.'}</small></span>
        <SegmentedControl label="Charts" value={chartMode} onChange={onChartMode}
          options={[{ value: 'line', label: 'Line' }, { value: 'bars', label: 'Bars' }]} />
      </div>
      <div className="settings-option-row">
        <span><strong>Spacing</strong><small>Choose relaxed or compact spacing. Applies immediately in Settings, Reports, My favourites and the Action centre.</small></span>
        <SegmentedControl label="Spacing" value={density} onChange={onDensity}
          options={[{ value: 'relaxed', label: 'Relaxed' }, { value: 'compact', label: 'Compact' }]} />
      </div>
      <label><span><strong>Header size</strong><small>Choose a comfortable or compact workspace header.</small></span>
        <select aria-label="Header size" value={compactHeader ? 'compact' : 'regular'}
          onChange={(event) => choose(onCompactHeader, event.target.value === 'compact')}>
          <option value="regular">Comfortable</option><option value="compact">Compact</option>
        </select></label>
      <label><span><strong>Menu position</strong><small>Place navigation beside the page or above it. The Top menu keeps every report reachable through Reports.</small></span>
        <select aria-label="Menu position" value={menuPosition} onChange={(event) => choose(onMenuPosition, event.target.value)}>
          <option value="left">Side</option><option value="top">Top</option>
        </select></label>
      <div className="settings-option-row settings-info-row">
        <span><strong>Company code currency</strong><small>Group EUR is converted by the server where a report has it. Document and company currencies stay separate in the supported reports.</small></span>
      </div>
    </div>
    <div className="settings-appearance-foot">
      <button type="button" className="settings-order-restore" onClick={onRestoreDefaults}>Restore display defaults</button>
      <p role="status" className="settings-status settings-restore-status">{restoreStatus}</p>
    </div>
  </section>;
}

function HomeLayoutCard() {
  const storageKey = homeOrderStorageKey();
  const [order, setOrder] = useState(() => loadOrder(browserStorage(), storageKey).order);
  const [status, setStatus] = useState('');

  const move = (id, direction) => {
    const next = moveSection(order, id, direction);
    if (next.every((value, index) => value === order[index])) return;
    setOrder(next);
    const storage = browserStorage();
    if (next.every((value, index) => value === DEFAULT_ORDER[index])) clearOrder(storage, storageKey);
    else saveOrder(storage, storageKey, next);
    setStatus(`Moved ${HOME_SECTION_LABELS[id]} ${direction < 0 ? 'up' : 'down'} in the Home layout.`);
  };

  const restore = () => {
    clearOrder(browserStorage(), storageKey);
    setOrder([...DEFAULT_ORDER]);
    setStatus('Default Home order restored.');
  };

  return <section className="card settings-card" aria-labelledby="settings-home-layout-heading">
    <h2 id="settings-home-layout-heading">Home layout</h2>
    <p className="settings-note">Move your most useful information to the top. The saved order applies to Home on this device.</p>
    <ol className="settings-order-list">
      {order.map((id, index) => (
        <li key={id} className="settings-order-item">
          <span className="settings-order-name">{HOME_SECTION_LABELS[id] ?? id}</span>
          <span className="settings-order-actions">
            <button type="button" className="settings-order-button"
              aria-label={`Move ${HOME_SECTION_LABELS[id] ?? id} up`}
              disabled={index === 0} onClick={() => move(id, -1)}>
              <span aria-hidden="true">↑</span>
            </button>
            <button type="button" className="settings-order-button"
              aria-label={`Move ${HOME_SECTION_LABELS[id] ?? id} down`}
              disabled={index === order.length - 1} onClick={() => move(id, 1)}>
              <span aria-hidden="true">↓</span>
            </button>
          </span>
        </li>
      ))}
    </ol>
    <div className="settings-order-foot">
      <button type="button" className="settings-order-restore" onClick={restore}>Restore defaults</button>
      <p role="status" className="settings-status settings-order-status">{status}</p>
    </div>
  </section>;
}

function PinnedReportsCard({ pinnedIds, onUnpin }) {
  const items = pinnedIds.map((id) => entryFor(id)).filter((entry) => entry && entry.kind === 'report');
  return <section className="card settings-card" aria-labelledby="settings-pinned-heading">
    <h2 id="settings-pinned-heading">Pinned reports</h2>
    <p className="settings-note">Star any report in Reports or My favourites to keep it here.</p>
    {items.length ? (
      <ul className="settings-pinned-list">
        {items.map((entry) => {
          const label = entry.label ?? entry.id;
          const question = REPORT_QUESTIONS[entry.id];
          const titleId = `settings-pinned-title-${entry.id}`;
          return <li key={entry.id} className="settings-pinned-item">
            <a className="settings-pinned-link" href={entry.path}>
              <strong id={titleId}>{label}</strong>
              {question && <small>{question}</small>}
            </a>
            <button type="button" className="settings-pin-button"
              aria-label="Unpin report" aria-describedby={titleId} title={`Unpin ${label}`}
              onClick={() => onUnpin(entry.id)}>
              <svg className="settings-ico" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" />
              </svg>
            </button>
          </li>;
        })}
      </ul>
    ) : (
      <p className="settings-status"><a className="settings-link" href="#/reports">Choose favourites</a> — use the star beside a report in Reports.</p>
    )}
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
          {roles.map((role, index) => <li key={`${role}-${index}`} className="settings-role">{roleWord(role)}</li>)}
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

// --- Numbers & Currency (Preferences -> Appearance) -------------------------

function NumbersCurrencyCard({
  appliedProp, scopeProp, userKey, workspaceKey, onChange,
}) {
  const scope = resolveNumberPreferenceScope(scopeProp, userKey, workspaceKey);
  const scopeKey = scope ? `${scope.user}|${scope.workspace}` : '';
  const controlled = appliedProp !== undefined;
  const [initial] = useState(() => (controlled
    ? {
      status: 'controlled',
      preferences: normalizeNumberPreferences(appliedProp),
      reason: null,
    }
    : inspectAppliedNumberPreferences(browserStorage(), scope)));
  const [internalApplied, setInternalApplied] = useState(() => initial.preferences);
  const applied = controlled ? normalizeNumberPreferences(appliedProp) : internalApplied;
  const [draft, setDraft] = useState(() => normalizeNumberPreferences(applied));
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState(() => (
    initial.status === 'corrupt' || initial.status === 'blocked' ? initial.reason : ''
  ));
  const appliedSignature = JSON.stringify(applied);

  // A changed user or workspace reloads that identity's saved format and
  // discards any draft from the previous scope (never leaks across users).
  useEffect(() => {
    if (controlled) return;
    const next = inspectAppliedNumberPreferences(browserStorage(), scope);
    setInternalApplied(next.preferences);
    setDraft(next.preferences);
    setDirty(false);
    setStatus(next.status === 'corrupt' || next.status === 'blocked' ? next.reason : '');
    // scoped identity is represented by scopeKey
  }, [scopeKey, controlled]);

  // Applied changes from another mounted screen or tab update the preview
  // only until the person starts editing this draft.
  useEffect(() => {
    if (dirty) return;
    setDraft(normalizeNumberPreferences(applied));
  }, [appliedSignature, dirty]);

  useEffect(() => {
    const unsubscribe = subscribeNumberPreferences((next) => {
      if (!controlled) setInternalApplied(next);
    });
    const onStorage = (event) => {
      const next = numberPreferencesFromStorageEvent(event.key, event.newValue, scope);
      if (next && !controlled) setInternalApplied(next);
    };
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    };
  }, [scopeKey, controlled]);

  const updateField = (field, value) => {
    setDraft((previous) => normalizeNumberPreferences({ ...previous, [field]: value }));
    setDirty(true);
    setStatus('Preview updated. Choose Save number format to apply it.');
  };

  const cancel = () => {
    setDraft(normalizeNumberPreferences(applied));
    setDirty(false);
    setStatus('Changes discarded. The last saved format is restored.');
  };

  const reset = () => {
    setDraft(normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS));
    setDirty(true);
    setStatus('Defaults are shown in the preview. Choose Save number format to apply them.');
  };

  const save = () => {
    const next = normalizeNumberPreferences(draft);
    const saved = saveNumberPreferences(browserStorage(), next, scope);
    if (!controlled) setInternalApplied(saved.preferences);
    if (typeof onChange === 'function') onChange(saved.preferences);
    setDraft(saved.preferences);
    setDirty(false);
    setStatus(saved.written
      ? 'Saved. Amounts, counts, percentages and tooltips across the app use this format.'
      : saved.reason === 'unscoped'
        ? 'Applied in this tab. Sign-in and workspace scope are needed before this device can store it.'
        : 'Applied in this tab. Preferences storage is blocked, so this device will not remember it.');
  };

  const onKeyDown = (event) => {
    if (!shouldCancelNumberDraftOnEscape(event, dirty)) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };

  const preview = numberFormatPreview(draft);
  const samples = preview.samples;
  const note = preview.note;
  return <section className="card settings-card settings-numbers-card"
    aria-labelledby="settings-numbers-heading" onKeyDown={onKeyDown}>
    <h2 id="settings-numbers-heading">Numbers &amp; Currency</h2>
    <p className="settings-note">Applied to amounts, counts, percentages and tooltips across the app.
      Changes preview immediately; Save applies the draft across the open app without reloading.
      Display rounding is decimal half away from zero; exact source values stay available in
      tooltips, screen readers, details and exports.</p>
    <div className="settings-options">
      <label><span><strong>Grouping</strong><small>Thousands and decimal separators. Off leaves digits
        ungrouped. IDs, fiscal years and company keys are never grouped.</small></span>
        <select aria-label="Grouping" value={draft.grouping}
          onChange={(event) => updateField('grouping', event.target.value)}>
          <option value="comma">Comma · 1,234,567.89</option>
          <option value="point">Point · 1.234.567,89</option>
          <option value="space">Space · 1 234 567,89</option>
          <option value="indian">Indian · 12,34,567.89</option>
          <option value="none">Off · 1234567.89</option>
        </select></label>
      <label><span><strong>Decimal places</strong><small>0, 1, 2, 3, 4 or 6 decimals for amounts.
        Original precision keeps each source value; currency precision uses BHD 3 and JPY 0 on demand.</small></span>
        <select aria-label="Decimal places" value={String(draft.decimalPlaces)}
          onChange={(event) => updateField('decimalPlaces', event.target.value)}>
          {DECIMAL_PLACE_OPTIONS.map((places) => (
            <option key={places} value={String(places)}>{places}</option>
          ))}
          <option value="original">Original precision</option>
          <option value="currency">Currency precision</option>
        </select></label>
      <div className="settings-option-row">
        <span><strong>Display</strong><small>Exact shows the full figure. Compact uses K, M or B and keeps
          the exact text for focus and screen readers. Automatic uses Compact from 1,000,000.</small></span>
        <SegmentedControl label="Display" value={draft.display} onChange={(value) => updateField('display', value)}
          options={[
            { value: 'exact', label: 'Exact' },
            { value: 'compact', label: 'Compact' },
            { value: 'automatic', label: 'Automatic' },
          ]} />
      </div>
      <label><span><strong>Currency label</strong><small>ISO before or after the amount. Symbol only for
        unambiguous currencies; mixed-currency views keep the ISO code visible.</small></span>
        <select aria-label="Currency label" value={draft.currencyDisplay}
          onChange={(event) => updateField('currencyDisplay', event.target.value)}>
          <option value="iso-before">ISO before · AED 1,234.50</option>
          <option value="iso-after">ISO after · 1,234.50 AED</option>
          <option value="symbol">Symbol · €1,234.50</option>
        </select></label>
      <label><span><strong>Percentage decimals</strong><small>Display digits for ratios, percentages and
        percentage points (pp stays distinct from %).</small></span>
        <select aria-label="Percentage decimals" value={String(draft.percentDigits)}
          onChange={(event) => updateField('percentDigits', event.target.value)}>
          {[0, 1, 2, 3].map((digits) => (
            <option key={digits} value={String(digits)}>{digits}</option>
          ))}
        </select></label>
      <div className="settings-option-row">
        <span><strong>Negative amounts</strong><small>Accounting wraps amounts in parentheses; Minus uses a
          leading minus sign. Percentages and percentage points keep a minus sign.</small></span>
        <SegmentedControl label="Negative amounts" value={draft.negativeStyle}
          onChange={(value) => updateField('negativeStyle', value)}
          options={[
            { value: 'accounting', label: '(1,234.56)' },
            { value: 'minus', label: '-1,234.56' },
          ]} />
      </div>
    </div>
    <section className="settings-numbers-preview" aria-labelledby="settings-numbers-preview-heading">
      <div className="settings-numbers-preview-head">
        <h3 id="settings-numbers-preview-heading">Preview</h3>
        <small>{note}</small>
      </div>
      <dl className="settings-number-samples">
        {samples.map((sample) => (
          <div className="settings-number-sample" key={sample.key}>
            <dt>{sample.label}<small>{sample.source}</small></dt>
            <dd>
              {sample.result.ok ? (
                <>
                  <output className="settings-number-value"
                    aria-label={`${sample.label}: ${sample.result.accessibleText}`}>
                    {sample.result.text}
                  </output>
                  {sample.result.residualNonZero || sample.result.compactApplied
                    ? <small className="settings-number-exact">Exact: {sample.result.exactText}</small>
                    : null}
                </>
              ) : <span className="settings-number-invalid">{sample.result.reason}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
    <div className="settings-appearance-foot settings-numbers-foot">
      <button type="button" className="settings-numbers-save" onClick={save}>Save number format</button>
      <button type="button" className="settings-order-restore" onClick={cancel}>Cancel</button>
      <button type="button" className="settings-order-restore" onClick={reset}>Reset to defaults</button>
      <p role="status" className="settings-status settings-restore-status">{status}</p>
    </div>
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
  amountMode: amountModeProp,
  onAmountMode,
  chartMode: chartModeProp,
  onChartMode,
  density: densityProp,
  onDensity,
  numberPreferences,
  numberPreferencesScope,
  onNumberPreferencesChange,
  userKey,
  workspaceKey,
}) {
  const active = SECTIONS.some((item) => item.id === section) ? section : 'appearance';
  const [amountMode, setAmountMode] = usePreference(
    amountModeProp, onAmountMode, PREFERENCE_KEYS.amountMode, ['compact', 'exact'], 'compact',
  );
  const [chartMode, setChartMode] = usePreference(
    chartModeProp, onChartMode, PREFERENCE_KEYS.chartMode, ['line', 'bars'], 'line',
  );
  const [density, setDensity] = usePreference(
    densityProp, onDensity, PREFERENCE_KEYS.density, ['relaxed', 'compact'], 'relaxed',
  );
  const [restoreStatus, setRestoreStatus] = useState('');
  const [pinnedIds, setPinnedIds] = useState(() => loadPinnedIds(browserStorage(), REPORT_PAGE_IDS));
  useEffect(() => {
    const sync = () => setPinnedIds(loadPinnedIds(browserStorage(), REPORT_PAGE_IDS));
    const unsubscribe = subscribePinnedReports(sync);
    const onStorage = (event) => {
      if (event.key === null || event.key === PINNED_REPORTS_KEY) sync();
    };
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    };
  }, []);
  const unpin = (id) => {
    const next = togglePinnedId(pinnedIds, id);
    setPinnedIds(next);
    savePinnedIds(browserStorage(), next);
    notifyPinnedReportsChanged();
  };
  const amountModeWired = amountModeProp !== undefined || typeof onAmountMode === 'function';
  const chartModeWired = chartModeProp !== undefined || typeof onChartMode === 'function';
  const restoreDefaults = () => {
    if (typeof onTheme === 'function') onTheme('light');
    if (typeof onMenuPosition === 'function') onMenuPosition('left');
    if (typeof onCompactHeader === 'function') onCompactHeader(false);
    setAmountMode('compact');
    setChartMode('line');
    setDensity('relaxed');
    setRestoreStatus('Display preferences restored to defaults.');
  };

  // Persist the presentation choices as harmless document attributes so the shell and charts
  // can pick them up before their own wiring props are passed.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.toggleAttribute('data-dense', density === 'compact');
    document.documentElement.setAttribute('data-amount-mode', amountMode);
    document.documentElement.setAttribute('data-chart-mode', chartMode);
  }, [amountMode, chartMode, density]);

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
    <section className={`settings-page${density === 'compact' ? ' settings-dense' : ''}`}
      aria-label="Settings" data-density={density}>
      <header className="page-head">
        <div>
          <p className="eyebrow">Settings</p>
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
          {active === 'appearance' && <div className="settings-stack">
            <AppearanceSection theme={theme} menuPosition={menuPosition}
              compactHeader={compactHeader} onTheme={onTheme} onMenuPosition={onMenuPosition}
              onCompactHeader={onCompactHeader}
              amountMode={amountMode} chartMode={chartMode} density={density}
              onAmountMode={setAmountMode} onChartMode={setChartMode} onDensity={setDensity}
              amountModeWired={amountModeWired} chartModeWired={chartModeWired}
              onRestoreDefaults={restoreDefaults} restoreStatus={restoreStatus} />
            <NumbersCurrencyCard appliedProp={numberPreferences}
              scopeProp={numberPreferencesScope} userKey={userKey} workspaceKey={workspaceKey}
              onChange={onNumberPreferencesChange} />
            <HomeLayoutCard />
            <PinnedReportsCard pinnedIds={pinnedIds} onUnpin={unpin} />
          </div>}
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
