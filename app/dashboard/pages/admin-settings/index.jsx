import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './styles.js';
import rulesStyles from './rules/rules-styles.js';
import AccountList from './AccountList.jsx';
import PartnerList from './PartnerList.jsx';
import Catalogue from './rules/Catalogue.jsx';
import {
  display, editorIdFor, isSettingNotEditable, mergeSettings, QUARANTINE_NOTICE,
} from './rules/rules-client.js';
import { consumeSettingHandoff } from '../admin-rules/handoff.js';
import { actionWithCsrf } from '../../api.js';
import { noStop } from '../../sentence.js';

const SETTINGS_URL = 'odata/v4/settings/list()';
const CATALOGUE_URL = 'odata/v4/rules/catalogue()';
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

// The read-only rules catalogue is DASH_Admin only. This page is only mounted
// inside the Admin gate for DASH_Admin, so non-admin roles never reach it.
function useRuleCatalogue() {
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
      const response = await fetch(CATALOGUE_URL, { signal: nextController.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const error = new Error(body.error?.message ?? `Request failed (${response.status})`);
        error.status = response.status;
        throw error;
      }
      const result = await response.json();
      if (!Array.isArray(result.value)) throw new Error('The service returned an invalid rules catalogue.');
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
  const catalogue = useRuleCatalogue();
  const [actionNotice, setActionNotice] = useState(null);
  const [actionRefusal, setActionRefusal] = useState(null);
  // One-use, validated handoff from the rules catalogue. The ID never enters
  // the URL; it is consumed once on mount and only used to reveal a control
  // that is already rendered and editable by the server response.
  const [handoffId] = useState(() => consumeSettingHandoff());
  const [handoffNotice, setHandoffNotice] = useState(null);
  const handoffDone = useRef(false);
  const handoffNoticeRef = useRef(null);
  const refreshButton = useRef(null);
  const focusSetting = useRef(null);
  useEffect(() => {
    if (!settings.loading && settings.rows && focusSetting.current) {
      const id = editorIdFor(focusSetting.current);
      focusSetting.current = null;
      globalThis.document.getElementById(id)?.focus();
    }
  }, [settings.loading, settings.rows]);
  const mergedRows = useMemo(() => mergeSettings(settings.rows, catalogue.rows, {
    catalogueLoaded: Array.isArray(catalogue.rows) && !catalogue.error,
    catalogueError: catalogue.error,
  }), [settings.rows, catalogue.rows, catalogue.error]);

  // Reveal and focus the handed-off setting after its list and catalogue have
  // loaded. Read-only or missing settings explain the state and focus stays on
  // the notice; no save, reset or submit is ever triggered here.
  useEffect(() => {
    if (!handoffId || handoffDone.current) return;
    if (settings.rows === null || catalogue.loading) return;
    handoffDone.current = true;
    const row = mergedRows.find((setting) => setting.name === handoffId);
    const controlId = editorIdFor(handoffId);
    const target = globalThis.document.getElementById(controlId);
    const usable = Boolean(row && row.editable === true && target && !target.disabled
      && target.getClientRects().length > 0);
    if (usable) {
      target.scrollIntoView?.({ block: 'center' });
      target.focus();
      setHandoffNotice(null);
      return;
    }
    const message = row
      ? 'That setting is read-only, so no edit field was opened. Its value is shown read-only here.'
      : 'That setting is not available in Admin Settings. No edit field was opened.';
    setHandoffNotice(message);
    requestAnimationFrame(() => handoffNoticeRef.current?.focus?.());
  }, [handoffId, settings.rows, catalogue.loading, mergedRows]);

  const refreshSettings = async () => {
    try {
      const rows = await settings.refresh();
      if (rows) setActionNotice(null);
    } catch {}
  };
  const refreshCatalogue = async () => {
    try {
      await catalogue.refresh();
    } catch {}
  };
  const performAction = async (action, setting, payload) => {
    setActionNotice(null);
    setActionRefusal(null);
    try {
      await actionWithCsrf(SETTINGS_SERVICE_URL, `odata/v4/settings/${action}`, payload);
    } catch (error) {
      if (isSettingNotEditable(error)) {
        const message = typeof error.message === 'string' && error.message.trim()
          ? error.message.trim() : QUARANTINE_NOTICE;
        focusSetting.current = null;
        setActionRefusal(message);
        try {
          await settings.refresh();
        } catch {}
        return { settingNotEditable: true, message };
      }
      throw error;
    }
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
    return null;
  };
  const setSetting = (setting, value) => performAction('set', setting, { name: setting.name, value });
  const resetSetting = (setting) => performAction('reset', setting, { name: setting.name });
  const loading = settings.loading || (settings.rows !== null && catalogue.loading);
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
          <p>Values are shown in plain language; exact service values are in Technical reference. “Using default” and “Changed” reflect the settings service default flag. The latest change shows the actor and time returned by the service when available. Changes and resets are validated and recorded by the service.</p>
          <p>Settings marked Not used are not applied to reports and have no save or reset controls here. Open “How this applies” for server consumer details and effective timing.</p>
        </section>

        <div className="admin-settings-toolbar">
          <h2>Calculation and access rules</h2>
          <button ref={refreshButton} type="button" className="btn" onClick={refreshSettings}>Refresh settings</button>
        </div>
        {loading && <p role="status" className="admin-settings-status">Loading settings…</p>}
        {settings.error && <p role="alert" className="admin-settings-error">
          {settings.rows !== null ? 'Settings could not be refreshed. Showing the last successfully loaded values. ' : 'Settings could not be loaded. '}
          {noStop(settings.error.message)}.{' '}
          <button type="button" className="btn" onClick={refreshSettings}>Retry</button>
        </p>}
        {catalogue.error && <p role="alert" className="admin-settings-error admin-settings-catalogue-error">
          Rule details could not be loaded, so effective timing and consumer details may be unavailable. {catalogue.error.message}.{' '}
          <button type="button" className="btn" onClick={refreshCatalogue}>Retry rule details</button>
        </p>}
        {handoffNotice && (
          <p
            ref={handoffNoticeRef}
            tabIndex={-1}
            role="status"
            className="admin-settings-handoff-notice"
          >
            {handoffNotice}
          </p>
        )}
        {actionNotice && (
          <div className="admin-settings-notice" role="status">
            <span className="admin-settings-action-notice">{actionNotice}</span>
            <button type="button" className="btn" onClick={() => setActionNotice(null)}>Clear message</button>
          </div>
        )}
        {actionRefusal && (
          <div className="admin-settings-refusal" role="alert">
            <span>{actionRefusal}</span>
            <button type="button" className="btn" onClick={() => setActionRefusal(null)}>Clear message</button>
          </div>
        )}
        {settings.rows !== null && !catalogue.loading && (
          <Catalogue rows={mergedRows} onSet={setSetting} onReset={resetSetting} />
        )}
      </section>
      <AccountList />
      <PartnerList />
    </>
  );
}

export default { id: 'admin-settings', title: 'Admin Settings', order: 100, area: null, kind: 'admin', Page };
