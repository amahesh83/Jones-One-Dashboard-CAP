import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './styles.js';
import rulesStyles from './rules/rules-styles.js';
import Catalogue from './rules/Catalogue.jsx';
import { display, editorIdFor } from './rules/rules-client.js';
import { actionWithCsrf } from '../../api.js';

const SETTINGS_URL = 'odata/v4/settings/list()';
const SETTINGS_SERVICE_URL = 'odata/v4/settings/';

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

function Page() {
  const settings = useSettings();
  const [actionNotice, setActionNotice] = useState(null);
  const refreshButton = useRef(null);
  const focusSetting = useRef(null);
  useEffect(() => {
    if (!settings.loading && settings.rows && focusSetting.current) {
      const id = editorIdFor(focusSetting.current);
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
      <style>{rulesStyles}</style>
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
          <p>Each setting shows whether it is editable and what reads it. Settings marked read-only are not applied to reports and have no save or reset controls here. Open “How this applies” for the consumer and effective timing.</p>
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
        {settings.rows !== null && (
          <Catalogue rows={settings.rows} onSet={setSetting} onReset={resetSetting} />
        )}
      </section>
    </>
  );
}

export default { id: 'admin-settings', title: 'Admin Settings', order: 100, area: null, kind: 'admin', Page };
