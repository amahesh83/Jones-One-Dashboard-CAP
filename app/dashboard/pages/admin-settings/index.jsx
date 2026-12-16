import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './styles.js';
import { actionWithCsrf } from '../../api.js';

const SETTINGS_URL = 'odata/v4/settings/list()';
const SETTINGS_SERVICE_URL = 'odata/v4/settings/';

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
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

function groupHeadingId(group) {
  return `admin-settings-group-${Array.from(group, (character) => character.codePointAt(0).toString(16)).join('-') || 'unknown'}`;
}

function SettingCard({ setting, onSet, onReset }) {
  const state = settingState(setting.is_default);
  const [draft, setDraft] = useState(setting.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => setDraft(setting.value ?? ''), [setting.value]);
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
  const reset = () => {
    if (busy || setting.is_default === true) return;
    if (!window.confirm(`Reset “${display(setting.label)}” to its service default?`)) return;
    runAction(() => onReset(setting));
  };
  return (
    <article className="card admin-setting-card">
      <div className="admin-setting-heading">
        <div><h3>{display(setting.label)}</h3><code>{display(setting.name)}</code></div>
        <span className={`admin-setting-state ${setting.is_default === true ? 'is-default' : setting.is_default === false ? 'is-changed' : 'is-unknown'}`}>
          <span className={`dot ${setting.is_default === false ? 'warn' : ''}`} aria-hidden="true" />{state}
        </span>
      </div>
      <p className="admin-setting-help">{display(setting.help)}</p>
      <dl className="admin-setting-values">
        <div><dt>Current value</dt><dd><code>{display(setting.value)}</code></dd></div>
        <div><dt>Default value</dt><dd><code>{display(setting.default_value)}</code></dd></div>
        <div><dt>Changed at</dt><dd>{display(setting.changed_at)}</dd></div>
      </dl>
      <div className="admin-setting-editor">
        <label htmlFor={`admin-setting-value-${groupHeadingId(setting.name)}`}>New value (JSON text)</label>
        <textarea
          id={`admin-setting-value-${groupHeadingId(setting.name)}`}
          aria-label={`New value (JSON text) for ${display(setting.label)}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={editorRows(setting.value)}
          disabled={busy}
          spellCheck="false"
        />
        <div className="admin-setting-actions">
          <button type="button" className="btn" aria-label={`Save change — ${display(setting.label)}`} onClick={() => {
            if (draft !== setting.value) runAction(() => onSet(setting, draft));
          }} aria-disabled={busy || draft === setting.value}>
            {busy ? 'Saving…' : 'Save change'}
          </button>
          <button type="button" className="btn" aria-label={`Reset to default — ${display(setting.label)}`} onClick={reset} aria-disabled={busy || setting.is_default === true}>Reset to default</button>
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
    <section className="admin-settings-group" key={group} aria-labelledby={headingId}>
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
      const id = `admin-setting-value-${groupHeadingId(focusSetting.current)}`;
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
        <header className="page-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Admin Settings</h1>
            <p>The registered settings catalogue, exactly as the service returns it.</p>
          </div>
        </header>
        <div className="admin-settings-intro">
          <p>This catalogue is global. Dashboard company and posting-date selections do not filter these settings.</p>
          <p>Current and default values are shown exactly as returned by the service. “Using default” and “Changed” reflect the service’s default flag. Changes and resets are validated and recorded by the service.</p>
        </div>

        <div className="admin-settings-toolbar">
          <h2>Registered settings</h2>
          <button ref={refreshButton} type="button" className="btn" onClick={refreshSettings}>Refresh settings</button>
        </div>
        {settings.loading && <p role="status" className="admin-settings-status">Loading settings…</p>}
        {settings.error && <p role="alert" className="admin-settings-error">
          {settings.rows !== null ? 'Settings could not be refreshed. Showing the last successfully loaded values. ' : 'Settings could not be loaded. '}
          {settings.error.message}.{' '}
          <button type="button" className="btn" onClick={refreshSettings}>Retry</button>
        </p>}
        {actionNotice && <p role="status" className="admin-settings-action-notice">{actionNotice}</p>}
        {settings.rows && <SettingGroups rows={settings.rows} onSet={setSetting} onReset={resetSetting} />}
      </section>
    </>
  );
}

export default { id: 'admin-settings', title: 'Admin Settings', order: 100, area: null, kind: 'admin', Page };
