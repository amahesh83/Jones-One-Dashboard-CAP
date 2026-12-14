import { useEffect, useState } from 'react';
import styles from './styles.js';

const SETTINGS_URL = 'odata/v4/settings/list()';

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function useSettings() {
  const [state, setState] = useState({ loading: true, rows: null, error: null });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, rows: null, error: null });
    fetch(SETTINGS_URL, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error?.message ?? `Request failed (${response.status})`);
      }
      const result = await response.json();
      if (!Array.isArray(result.value)) throw new Error('The service returned an invalid settings list.');
      return result.value;
    }).then((rows) => {
      if (!controller.signal.aborted) setState({ loading: false, rows, error: null });
    }).catch((error) => {
      if (!controller.signal.aborted) setState({ loading: false, rows: null, error });
    });
    return () => controller.abort();
  }, [retry]);
  return { ...state, refresh: () => setRetry((value) => value + 1) };
}

function settingState(isDefault) {
  if (isDefault === true) return 'Using default';
  if (isDefault === false) return 'Changed';
  return 'Not available';
}

function groupHeadingId(group) {
  return `admin-settings-group-${Array.from(group, (character) => character.codePointAt(0).toString(16)).join('-') || 'unknown'}`;
}

function SettingCard({ setting }) {
  const state = settingState(setting.is_default);
  return (
    <article className="admin-setting-card">
      <div className="admin-setting-heading">
        <div><h3>{display(setting.label)}</h3><code>{display(setting.name)}</code></div>
        <span className={`admin-setting-state ${setting.is_default === true ? 'is-default' : setting.is_default === false ? 'is-changed' : 'is-unknown'}`}>
          {state}
        </span>
      </div>
      <p className="admin-setting-help">{display(setting.help)}</p>
      <dl className="admin-setting-values">
        <div><dt>Current value</dt><dd><code>{display(setting.value)}</code></dd></div>
        <div><dt>Default value</dt><dd><code>{display(setting.default_value)}</code></dd></div>
        <div><dt>Changed at</dt><dd>{display(setting.changed_at)}</dd></div>
      </dl>
    </article>
  );
}

function SettingGroups({ rows }) {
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
        <SettingCard key={setting.name} setting={setting} />
      ))}</div>
    </section>
  );
  });
}

function Page() {
  const settings = useSettings();
  return (
    <>
      <style>{styles}</style>
      <section className="admin-settings-page" aria-label="Admin Settings catalogue">
        <header className="admin-settings-intro">
          <p className="admin-settings-eyebrow">ADMIN CATALOGUE</p>
          <p className="admin-settings-label">Admin-only settings · read-only</p>
          <p>This catalogue is global. Dashboard company and posting-date selections do not filter these settings.</p>
          <p>Current and default values are shown exactly as returned by the service. “Using default” and “Changed” reflect the service’s default flag. This page does not change settings.</p>
        </header>

        <div className="admin-settings-toolbar">
          <h2>Registered settings</h2>
          <button type="button" onClick={settings.refresh}>Refresh settings</button>
        </div>
        {settings.loading && <p role="status" className="admin-settings-status">Loading settings…</p>}
        {settings.error && <p role="alert" className="admin-settings-error">
          Settings could not be loaded: {settings.error.message}.{' '}
          <button type="button" onClick={settings.refresh}>Retry</button>
        </p>}
        {settings.rows && <SettingGroups rows={settings.rows} />}
      </section>
    </>
  );
}

export default { id: 'admin-settings', title: 'Admin Settings', order: 100, area: 'Administration', Page };
