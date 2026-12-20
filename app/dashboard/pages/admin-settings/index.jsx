import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './styles.js';
import { actionWithCsrf } from '../../api.js';

const SETTINGS_URL = 'odata/v4/settings/list()';
const SETTINGS_SERVICE_URL = 'odata/v4/settings/';

// The control shape for the definitions in srv/admin-settings-registry.ts at this
// revision. Labels, help, current values, defaults and groups always come from the
// settings service; an unknown future setting falls back to a JSON text editor.
// Numeric ranges are read from the runtime help text when it states them, else
// from this fallback.
// The option sets below mirror srv/admin-settings-registry.ts at this revision; the server still validates every value.
const EDITOR_CONFIG = {
  'timing.overdue_tolerance_days': {
    kind: 'number', min: 0, max: 30,
    message: 'The tolerance must be a whole number of days from 0 to 30',
  },
  'committed.categories': {
    kind: 'list', options: ['PO', 'SCHEDULING_AGREEMENT'],
    emptyMessage: 'Committed categories must be a non-empty list of words',
  },
  'committed.included_states': {
    kind: 'list', options: ['ACTIVE', 'BLOCKED', 'UNRELEASED'], required: ['ACTIVE'],
    emptyMessage: 'Committed states must be a non-empty list of words',
    requiredMessage: 'Committed states must include ACTIVE',
  },
  'diagnostics.record_detail_roles': {
    kind: 'list', options: ['viewer', 'analyst', 'technical', 'admin'],
    emptyMessage: 'Record-detail roles must be a non-empty list of words',
  },
  'diagnostics.retention_days': {
    kind: 'number', min: 1, max: 365,
    message: 'The retention must be a whole number of days from 1 to 365',
  },
  'snapshots.rollback_steps': {
    kind: 'number', min: 1, max: 5,
    message: 'The number of versions must be a whole number from 1 to 5',
  },
};

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function parseJson(value) {
  try { return JSON.parse(value); } catch { return undefined; }
}

function parseList(value) {
  if (Array.isArray(value)) return value;
  const parsed = parseJson(value);
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
}

function editorFor(setting) {
  const config = EDITOR_CONFIG[setting.name];
  const value = parseJson(setting.value);
  const defaultValue = parseJson(setting.default_value);
  let kind = config?.kind;
  if (!kind) {
    if (typeof value === 'number') kind = 'number';
    else if (Array.isArray(value)) kind = 'list';
    else kind = 'json';
  }
  if (kind === 'number') {
    const range = /\b(\d+)\s+to\s+(\d+)\b/.exec(String(setting.help ?? ''));
    const runtimeMin = range ? Number(range[1]) : undefined;
    const runtimeMax = range ? Number(range[2]) : undefined;
    const min = Number.isInteger(runtimeMin) ? runtimeMin : config?.min;
    const max = Number.isInteger(runtimeMax) ? runtimeMax : config?.max;
    return {
      kind: 'number', min, max,
      message: config?.message ?? `Enter a whole number${Number.isInteger(min) && Number.isInteger(max) ? ` from ${min} to ${max}` : ''}.`,
    };
  }
  if (kind === 'list') {
    const options = [];
    const add = (item) => { if (typeof item === 'string' && !options.includes(item)) options.push(item); };
    (config?.options ?? []).forEach(add);
    (Array.isArray(defaultValue) ? defaultValue : []).forEach(add);
    (Array.isArray(value) ? value : []).forEach(add);
    return {
      kind: 'list',
      options,
      required: config?.required ?? [],
      emptyMessage: config?.emptyMessage ?? 'Choose at least one option.',
      requiredMessage: config?.requiredMessage ?? 'A required option must stay selected.',
    };
  }
  return { kind: 'json' };
}

function canonicalList(editor, selected) {
  return JSON.stringify(editor.options.filter((option) => selected.includes(option)));
}

function validateDraft(editor, draft) {
  if (editor.kind === 'number') {
    const raw = String(draft ?? '').trim();
    const number = Number(raw);
    if (raw === '' || !Number.isInteger(number)) return { error: editor.message };
    if (Number.isInteger(editor.min) && number < editor.min) return { error: editor.message };
    if (Number.isInteger(editor.max) && number > editor.max) return { error: editor.message };
    return { value: JSON.stringify(number) };
  }
  if (editor.kind === 'list') {
    const selected = parseList(draft);
    const canonical = JSON.parse(canonicalList(editor, selected));
    if (!canonical.length) return { error: editor.emptyMessage };
    if (editor.required.some((item) => !canonical.includes(item))) return { error: editor.requiredMessage };
    return { value: canonicalList(editor, selected) };
  }
  return { value: draft };
}

function editorRows(value) {
  try { return Array.isArray(JSON.parse(value)) ? 3 : 1; } catch { return 2; }
}

function useSettings() {
  const [state, setState] = useState({ loading: true, rows: null, error: null });
  const mounted = useRef(false);
  const generation = useRef(0);
  const controller = useRef(null);
  const refresh = useCallback(async () => {
    if (!mounted.current) return null;
    controller.current?.abort();
    const nextController = new AbortController();
    controller.current = nextController;
    const currentGeneration = ++generation.current;
    setState((current) => ({ loading: true, rows: current.rows, error: null }));
    try {
      const response = await fetch(SETTINGS_URL, { signal: nextController.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error?.message ?? `Request failed (${response.status})`);
      }
      const result = await response.json();
      if (!Array.isArray(result.value)) throw new Error('The service returned an invalid settings list.');
      if (mounted.current && generation.current === currentGeneration && !nextController.signal.aborted) {
        setState({ loading: false, rows: result.value, error: null });
      }
      return result.value;
    } catch (error) {
      if (!mounted.current || generation.current !== currentGeneration || nextController.signal.aborted) return null;
      setState((current) => ({ loading: false, rows: current.rows, error }));
      throw error;
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    refresh().catch(() => {});
    return () => {
      mounted.current = false;
      generation.current += 1;
      controller.current?.abort();
    };
  }, [refresh]);
  return { ...state, refresh };
}

function settingState(isDefault) {
  if (isDefault === true) return 'Using default';
  if (isDefault === false) return 'Changed';
  return 'Not available';
}

// The latest actor and time the service recorded for a changed setting. A
// setting still using its default has no stored row, so neither is available.
function lastChange(setting) {
  if (setting.is_default === true) return 'Not available';
  const parts = [setting.changed_by, setting.changed_at]
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map(String);
  return parts.length ? parts.join(' · ') : 'Not available';
}

function groupHeadingId(group) {
  return `admin-settings-group-${Array.from(group, (character) => character.codePointAt(0).toString(16)).join('-') || 'unknown'}`;
}

function editorId(setting) {
  return `admin-setting-value-${groupHeadingId(setting.name)}`;
}

function SettingCard({ setting, onSet, onReset }) {
  const state = settingState(setting.is_default);
  const editor = editorFor(setting);
  const [draft, setDraft] = useState(setting.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => setDraft(setting.value ?? ''), [setting.value]);

  const currentList = editor.kind === 'list' ? parseList(setting.value) : [];
  const draftList = editor.kind === 'list' ? parseList(draft) : [];
  const draftCanonical = editor.kind === 'list' ? canonicalList(editor, draftList) : draft;
  const currentCanonical = editor.kind === 'list' ? canonicalList(editor, currentList) : (setting.value ?? '');
  const changed = draftCanonical !== currentCanonical;

  const runAction = async (action) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (actionError) {
      if (mounted.current) setError(`Could not update ${display(setting.label)}: ${actionError.message}`);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const save = () => {
    if (busy) return;
    const checked = validateDraft(editor, draft);
    if (checked.error) {
      setError(checked.error);
      return;
    }
    if (checked.value === currentCanonical) return;
    runAction(() => onSet(setting, checked.value));
  };
  const cancel = () => {
    if (busy) return;
    setDraft(setting.value ?? '');
    setError(null);
  };
  const reset = () => {
    if (busy || setting.is_default === true) return;
    if (!window.confirm(`Reset “${display(setting.label)}” to its service default?`)) return;
    runAction(() => onReset(setting));
  };
  const toggleOption = (option) => {
    if (busy) return;
    const next = draftList.includes(option)
      ? draftList.filter((value) => value !== option)
      : [...draftList, option];
    setDraft(canonicalList(editor, next));
    setError(null);
  };
  const focusOption = editor.kind === 'list'
    ? (editor.options.find((option) => !editor.required.includes(option)) ?? editor.options[0])
    : null;

  return (
    <article className="admin-setting-card">
      <div className="admin-setting-heading">
        <div>
          <h3>{display(setting.label)}</h3>
          <code>{display(setting.name)}</code>
        </div>
        <span className={`admin-setting-state ${setting.is_default === true ? 'is-default' : setting.is_default === false ? 'is-changed' : 'is-unknown'}`}>
          <span className={`dot ${setting.is_default === false ? 'warn' : ''}`} aria-hidden="true" />{state}
        </span>
      </div>
      <p className="admin-setting-help">{display(setting.help)}</p>
      <dl className="admin-setting-values">
        <div><dt>Current value</dt><dd><code>{display(setting.value)}</code></dd></div>
        <div><dt>Default value</dt><dd><code>{display(setting.default_value)}</code></dd></div>
        <div><dt>Last change</dt><dd>{lastChange(setting)}</dd></div>
      </dl>
      <div className="admin-setting-editor">
        {editor.kind === 'number' && (
          <>
            <label htmlFor={editorId(setting)}>
              New value{Number.isInteger(editor.min) && Number.isInteger(editor.max) ? ` (whole number from ${editor.min} to ${editor.max})` : ' (whole number)'}
            </label>
            <input
              id={editorId(setting)}
              type="number"
              step="1"
              min={Number.isInteger(editor.min) ? editor.min : undefined}
              max={Number.isInteger(editor.max) ? editor.max : undefined}
              aria-label={`New value for ${display(setting.label)}`}
              value={draft}
              onChange={(event) => { setDraft(event.target.value); setError(null); }}
              disabled={busy}
            />
          </>
        )}
        {editor.kind === 'list' && (
          <fieldset className="admin-setting-choices" aria-label={`New value for ${display(setting.label)}`} disabled={busy}>
            <legend>New value</legend>
            <div className="admin-setting-choice-list">
              {editor.options.map((option) => {
                const required = editor.required.includes(option);
                return (
                  <label key={option} className={`admin-setting-choice${required ? ' is-required' : ''}`}>
                    <input
                      id={option === focusOption ? editorId(setting) : undefined}
                      type="checkbox"
                      checked={draftList.includes(option)}
                      disabled={busy || required}
                      onChange={() => toggleOption(option)}
                    />
                    <span>{option}</span>
                  </label>
                );
              })}
            </div>
            {editor.required.length > 0 && (
              <p className="admin-setting-choice-note">{editor.required.join(', ')} must stay selected.</p>
            )}
          </fieldset>
        )}
        {editor.kind === 'json' && (
          <>
            <label htmlFor={editorId(setting)}>New value (JSON text)</label>
            <textarea
              id={editorId(setting)}
              aria-label={`New value (JSON text) for ${display(setting.label)}`}
              value={draft}
              onChange={(event) => { setDraft(event.target.value); setError(null); }}
              rows={editorRows(setting.value)}
              disabled={busy}
              spellCheck="false"
            />
          </>
        )}
        <div className="admin-setting-actions">
          <button type="button" className="btn primary" aria-label={`Save change — ${display(setting.label)}`} onClick={save}
            disabled={busy || !changed}>
            {busy ? 'Saving…' : 'Save change'}
          </button>
          <button type="button" className="btn" aria-label={`Cancel changes — ${display(setting.label)}`} onClick={cancel}
            disabled={busy || (!changed && !error)}>Cancel</button>
          <button type="button" className="btn" aria-label={`Reset to default — ${display(setting.label)}`} onClick={reset}
            disabled={busy || setting.is_default === true}>Reset to default</button>
        </div>
        {busy && <p role="status" className="admin-setting-action-status">Updating {display(setting.label)}…</p>}
        {error && <p role="alert" className="admin-setting-action-error">{error}</p>}
      </div>
    </article>
  );
}

function SettingGroups({ rows, onSet, onReset }) {
  const groups = new Map();
  rows.forEach((setting) => {
    const group = display(setting.group);
    groups.set(group, [...(groups.get(group) ?? []), setting]);
  });
  if (!groups.size) {
    return <p role="status" className="admin-settings-status">No settings were returned. Available settings and values are unknown.</p>;
  }
  return [...groups].map(([group, settings]) => {
    const headingId = groupHeadingId(group);
    return (
      <section className="panel admin-settings-group" key={group} aria-labelledby={headingId}>
        <h2 id={headingId}>{group}</h2>
        <div className="admin-settings-grid">{settings.map((setting) => (
          <SettingCard key={setting.name} setting={setting} onSet={onSet} onReset={onReset} />
        ))}</div>
      </section>
    );
  });
}

function Page() {
  const settings = useSettings();
  const [actionNotice, setActionNotice] = useState(null);
  const refreshButton = useRef(null);
  const focusSetting = useRef(null);
  useEffect(() => {
    if (!settings.loading && settings.rows && focusSetting.current) {
      const id = editorId({ name: focusSetting.current });
      focusSetting.current = null;
      globalThis.document.getElementById(id)?.focus();
    }
  }, [settings.loading, settings.rows]);
  const refreshSettings = async () => {
    try {
      const rows = await settings.refresh();
      if (rows) setActionNotice(null);
    } catch {}
  };
  const performAction = async (action, setting, payload) => {
    setActionNotice(null);
    await actionWithCsrf(SETTINGS_SERVICE_URL, `odata/v4/settings/${action}`, payload);
    focusSetting.current = setting.name;
    refreshButton.current?.focus();
    try {
      const rows = await settings.refresh();
      if (rows) {
        const result = action === 'reset' ? 'was reset to the service default' : 'was saved';
        setActionNotice(`${display(setting.label)} ${result}; the returned value has been refreshed.`);
      }
    } catch (error) {
      focusSetting.current = null;
      setActionNotice(`${display(setting.label)} was updated, but settings could not be refreshed: ${error.message}`);
    }
  };
  const setSetting = (setting, value) => performAction('set', setting, { name: setting.name, value });
  const resetSetting = (setting) => performAction('reset', setting, { name: setting.name });
  return (
    <>
      <style>{styles}</style>
      <section className="admin-settings-page" aria-label="Admin Settings catalogue">
        <header className="page-head admin-settings-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Admin Settings</h1>
            <p>The registered settings catalogue, exactly as the service returns it.</p>
          </div>
        </header>
        <section className="panel admin-settings-intro" aria-label="Admin settings notes">
          <p>This catalogue is global. Dashboard company and posting-date selections do not filter these settings.</p>
          <p>Current and default values are shown exactly as returned by the service. “Using default” and “Changed” reflect the service’s default flag. The latest change shows the actor and time returned by the service when available. Changes and resets are validated and recorded by the service.</p>
        </section>

        <div className="admin-settings-toolbar">
          <h2>Calculation and access rules</h2>
          <button ref={refreshButton} type="button" className="btn" onClick={refreshSettings}>Refresh settings</button>
        </div>
        {settings.loading && <p role="status" className="admin-settings-status">Loading settings…</p>}
        {settings.error && <p role="alert" className="admin-settings-error">
          {settings.rows !== null ? 'Settings could not be refreshed. Showing the last successfully loaded values. ' : 'Settings could not be loaded. '}
          {settings.error.message}.{' '}
          <button type="button" className="btn" onClick={refreshSettings}>Retry</button>
        </p>}
        {actionNotice && (
          <div className="admin-settings-notice" role="status">
            <span className="admin-settings-action-notice">{actionNotice}</span>
            <button type="button" className="btn" onClick={() => setActionNotice(null)}>Clear message</button>
          </div>
        )}
        {settings.rows && <SettingGroups rows={settings.rows} onSet={setSetting} onReset={resetSetting} />}
      </section>
    </>
  );
}

export default { id: 'admin-settings', title: 'Admin Settings', order: 100, area: null, kind: 'admin', Page };
