// Catalogue, search and one setting card (orchestrated by ../index.jsx).
import { useEffect, useRef, useState } from 'react';
import Field from './Field.jsx';
import AppliedRule from './AppliedRule.jsx';
import {
  canonicalCurrent, display, editorFor, editorIdFor, filterSettings, groupHeadingId,
  initialDraft, isChanged, isQuarantined, lastChange, metaFor, QUARANTINE_NOTICE,
  QUARANTINE_REASON, searchSummary, settingState, validateDraft,
} from './rules-client.js';

export function SettingCard({ setting, onSet, onReset }) {
  const state = settingState(setting.is_default);
  const quarantined = isQuarantined(setting.name);
  const meta = metaFor(setting);
  const editor = editorFor(setting);
  const controlId = editorIdFor(setting);
  const label = display(setting.label);
  const [draft, setDraft] = useState(() => initialDraft(editor, setting));
  const [busy, setBusy] = useState(false);
  // { message, field } keeps local field validation separate from service errors.
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Refresh returned values only replace the draft when the service value changes,
  // so drafts of other settings survive a refresh and a failed save keeps its entry.
  useEffect(() => {
    setDraft(initialDraft(editorFor(setting), setting));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setting.value, setting.default_value]);

  const changed = isChanged(editor, setting, draft);

  const runAction = async (action) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (actionError) {
      if (mounted.current) {
        setError({ message: `Could not update ${label}: ${actionError.message}`, field: false });
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const save = () => {
    if (busy) return;
    const checked = validateDraft(editor, draft);
    if (checked.error) {
      setError({ message: checked.error, field: true });
      return;
    }
    if (checked.value === canonicalCurrent(editor, setting)) return;
    runAction(() => onSet(setting, checked.value));
  };
  const changeDraft = (next) => {
    if (busy) return;
    setDraft(next);
    setError(null);
  };
  const cancel = () => {
    if (busy) return;
    setDraft(initialDraft(editor, setting));
    setError(null);
  };
  const reset = () => {
    if (busy || setting.is_default === true) return;
    if (!window.confirm(`Reset “${label}” to its service default?`)) return;
    runAction(() => onReset(setting));
  };
  const focusInvalid = () => {
    const target = globalThis.document.getElementById(controlId);
    if (target) target.focus();
  };

  return (
    <article
      className={`admin-setting-card ${quarantined ? 'is-quarantined' : 'is-editable'}`}
      data-setting-name={setting.name ?? ''}
    >
      <div className="admin-setting-heading">
        <div>
          <h3>{label}</h3>
          <code>{display(setting.name)}</code>
        </div>
        <div className="admin-setting-badges">
          <span className={`admin-setting-state ${setting.is_default === true ? 'is-default' : setting.is_default === false ? 'is-changed' : 'is-unknown'}`}>
            <span className={`dot ${setting.is_default === false ? 'warn' : ''}`} aria-hidden="true" />{state}
          </span>
          <span className={`admin-setting-c2v ${quarantined ? 'is-quarantined' : 'is-editable'}`}>
            {meta.statusLabel}
          </span>
        </div>
      </div>
      <p className="admin-setting-help">{display(setting.help)}</p>
      {quarantined ? (
        <div className="admin-setting-quarantine" role="note" aria-label={`Read-only notice for ${label}`}>
          <p className="admin-setting-quarantine-title">{QUARANTINE_NOTICE}</p>
          <p className="admin-setting-quarantine-reason">{QUARANTINE_REASON}</p>
          <p className="admin-setting-quarantine-note">
            Read-only: no active runtime consumer reads this setting. Its stored value and metadata are shown
            for compatibility; no save or reset controls are offered.
          </p>
        </div>
      ) : (
        <p className="admin-setting-timing">
          <strong>Effect and timing:</strong> {meta.timingShort}
        </p>
      )}
      <dl className="admin-setting-values">
        <div><dt>Current value</dt><dd><code>{display(setting.value)}</code></dd></div>
        <div><dt>Default value</dt><dd><code>{display(setting.default_value)}</code></dd></div>
        <div><dt>Last change</dt><dd>{lastChange(setting)}</dd></div>
      </dl>
      {!quarantined && (
        <div className="admin-setting-editor">
          <Field
            setting={setting}
            editor={editor}
            draft={draft}
            onChange={changeDraft}
            disabled={busy}
            controlId={controlId}
            invalid={Boolean(error?.field)}
            fieldError={error?.field ? error.message : null}
            meta={meta}
          />
          <div className="admin-setting-actions">
            <button
              type="button"
              className="btn primary"
              aria-label={`Save change — ${label}`}
              onClick={save}
              disabled={busy || !changed}
            >
              {busy ? 'Saving…' : 'Save change'}
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`Cancel changes — ${label}`}
              onClick={cancel}
              disabled={busy || (!changed && !error)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`Reset to default — ${label}`}
              onClick={reset}
              disabled={busy || setting.is_default === true}
            >
              Reset to default
            </button>
          </div>
          {busy && <p role="status" className="admin-setting-action-status">Updating {label}…</p>}
          {error && (
            <p role="alert" className="admin-setting-action-error">
              {error.field ? (
                <a
                  href={`#${controlId}`}
                  className="admin-setting-error-link"
                  onClick={(event) => {
                    event.preventDefault();
                    focusInvalid();
                  }}
                >
                  {error.message}
                </a>
              ) : error.message}
            </p>
          )}
        </div>
      )}
      {quarantined && (
        <p className="admin-setting-readonly-meta">
          <strong>Read-only metadata:</strong> stored value, default, last change and default flag come from
          the settings service. This setting is not used when reports are built or read.
        </p>
      )}
      <AppliedRule setting={setting} meta={meta} panelId={`${controlId}-explanation`} />
    </article>
  );
}

function SearchControls({ total, shown, query, onQueryChange, inputRef }) {
  const clear = () => {
    onQueryChange('');
    inputRef.current?.focus();
  };
  return (
    <section className="panel admin-settings-search" aria-label="Search settings">
      <div className="admin-settings-search-row">
        <label htmlFor="admin-settings-search-input">Search settings</label>
        <div className="admin-settings-search-controls">
          <input
            ref={inputRef}
            id="admin-settings-search-input"
            type="search"
            value={query}
            placeholder="Search by name, label, help or group"
            aria-controls="admin-settings-results"
            autoComplete="off"
            spellCheck="false"
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                onQueryChange('');
              }
            }}
          />
          <button type="button" className="btn" onClick={clear} disabled={!query}>Clear search</button>
        </div>
        <p className="admin-settings-search-status" role="status">
          {searchSummary(total, shown, query)}
        </p>
      </div>
    </section>
  );
}

export default function Catalogue({ rows, onSet, onReset }) {
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    return <p role="status" className="admin-settings-status">No settings were returned. Available settings and values are unknown.</p>;
  }
  const filtered = filterSettings(list, query);
  const groups = new Map();
  filtered.forEach((setting) => {
    const group = display(setting.group);
    groups.set(group, [...(groups.get(group) ?? []), setting]);
  });
  return (
    <>
      <SearchControls
        total={list.length}
        shown={filtered.length}
        query={query}
        onQueryChange={setQuery}
        inputRef={searchRef}
      />
      <div id="admin-settings-results" className="admin-settings-results">
        {filtered.length === 0 ? (
          <section className="panel admin-settings-no-results" aria-label="No matching settings">
            <p>No settings match “{query.trim()}”.</p>
            <p>Try a setting name, label, group or help word, or show all {list.length} settings.</p>
            <button
              type="button"
              className="btn"
              onClick={() => { setQuery(''); searchRef.current?.focus(); }}
            >
              Show all {list.length} settings
            </button>
          </section>
        ) : (
          [...groups].map(([group, settings]) => {
            const headingId = groupHeadingId(group);
            return (
              <section className="panel admin-settings-group" key={group} aria-labelledby={headingId}>
                <div className="admin-settings-group-head">
                  <h2 id={headingId}>{group}</h2>
                  <span className="admin-settings-group-count">
                    {settings.length} {settings.length === 1 ? 'setting' : 'settings'}
                  </span>
                </div>
                <div className="admin-settings-grid">
                  {settings.map((setting, index) => (
                    <SettingCard
                      key={setting.name ?? `${group}-${index}`}
                      setting={setting}
                      onSet={onSet}
                      onReset={onReset}
                    />
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>
    </>
  );
}
