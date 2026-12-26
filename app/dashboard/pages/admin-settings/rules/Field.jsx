// Typed editor control for one editable setting. All labels, ids and
// aria-describedby links are derived from the setting name so the error
// summary can focus the invalid field.
import {
  canonicalList, display, editorRows, optionLabel, parseBoolean, parseList, rangeText,
} from './rules-client.js';

export default function Field({
  setting, editor, draft, onChange, disabled, controlId, invalid, fieldError, meta,
}) {
  const label = display(setting.label);
  const hintId = `${controlId}-hint`;
  const examplesId = `${controlId}-examples`;
  const errorId = `${controlId}-error`;
  const privacyId = `${controlId}-privacy`;
  const describedBy = [
    hintId,
    editor.kind === 'boolean' && meta.privacyNote ? privacyId : null,
    examplesId,
    fieldError ? errorId : null,
  ]
    .filter(Boolean).join(' ');

  if (editor.kind === 'number') {
    const range = rangeText(editor);
    const unit = editor.unit ?? 'units';
    const title = `New value (${unit})`;
    const hint = meta.rangeHint ?? (range
      ? `Enter a whole number from ${range} ${unit}.`
      : `Enter a whole number of ${unit}.`);
    return (
      <div className="admin-setting-field">
        <label htmlFor={controlId}>{title}</label>
        <div className="admin-setting-number-row">
          <input
            id={controlId}
            type="number"
            step="1"
            min={Number.isInteger(editor.min) ? editor.min : undefined}
            max={Number.isInteger(editor.max) ? editor.max : undefined}
            inputMode="numeric"
            aria-label={`${title} for ${label}`}
            aria-describedby={describedBy}
            aria-invalid={invalid ? 'true' : undefined}
            value={draft}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
          />
        </div>
        <p id={hintId} className="admin-setting-field-hint">{hint}</p>
        {(meta.examples ?? []).length > 0 && (
          <ul id={examplesId} className="admin-setting-examples">
            {meta.examples.map((example) => <li key={example}>{example}</li>)}
          </ul>
        )}
        {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
      </div>
    );
  }

  if (editor.kind === 'codes') {
    return (
      <div className="admin-setting-field">
        <label htmlFor={controlId}>New value</label>
        <div className="admin-setting-number-row">
          <input
            id={controlId}
            type="text"
            autoComplete="off"
            spellCheck="false"
            aria-label={`New value for ${label}`}
            aria-describedby={describedBy}
            aria-invalid={invalid ? 'true' : undefined}
            value={draft}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
          />
        </div>
        <p id={hintId} className="admin-setting-field-hint">{meta.rangeHint}</p>
        {(meta.examples ?? []).length > 0 && (
          <ul id={examplesId} className="admin-setting-examples">
            {meta.examples.map((example) => <li key={example}>{example}</li>)}
          </ul>
        )}
        {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
      </div>
    );
  }

  if (editor.kind === 'choice') {
    return (
      <div className="admin-setting-field">
        <fieldset
          className="admin-setting-choices"
          aria-label={`New value for ${label}`}
          aria-describedby={describedBy}
          aria-invalid={invalid ? 'true' : undefined}
          disabled={disabled}
        >
          <legend>New value</legend>
          <div className="admin-setting-choice-list">
            {editor.options.map((option, index) => (
              <label key={option} className="admin-setting-choice">
                <input
                  id={index === 0 ? controlId : undefined}
                  type="radio"
                  name={controlId}
                  value={option}
                  checked={draft === option}
                  aria-describedby={describedBy}
                  onChange={() => onChange(option)}
                />
                <span>{optionLabel(setting.name, option)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p id={hintId} className="admin-setting-field-hint">{meta.rangeHint}</p>
        {(meta.examples ?? []).length > 0 && (
          <ul id={examplesId} className="admin-setting-examples">
            {meta.examples.map((example) => <li key={example}>{example}</li>)}
          </ul>
        )}
        {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
      </div>
    );
  }

  if (editor.kind === 'list') {
    const draftList = parseList(draft);
    const focusOption = editor.options.find((option) => !editor.required.includes(option)) ?? editor.options[0];
    const toggle = (option) => {
      const next = draftList.includes(option)
        ? draftList.filter((value) => value !== option)
        : [...draftList, option];
      onChange(canonicalList(editor, next));
    };
    return (
      <div className="admin-setting-field">
        <fieldset
          className="admin-setting-choices"
          aria-label={`New value for ${label}`}
          aria-describedby={describedBy}
          aria-invalid={invalid ? 'true' : undefined}
          disabled={disabled}
        >
          <legend>New value</legend>
          <div className="admin-setting-choice-list">
            {editor.options.map((option) => {
              const required = editor.required.includes(option);
              return (
                <label key={option} className={`admin-setting-choice${required ? ' is-required' : ''}`}>
                  <input
                    id={option === focusOption ? controlId : undefined}
                    type="checkbox"
                    checked={draftList.includes(option)}
                    disabled={disabled || required}
                    aria-describedby={describedBy}
                    onChange={() => toggle(option)}
                  />
                  <span>{optionLabel(setting.name, option)}</span>
                </label>
              );
            })}
          </div>
          <p className="admin-setting-choice-note">
            {draftList.length} selected{editor.required.length > 0
              ? `. ${editor.required.map((option) => optionLabel(setting.name, option)).join(', ')} must stay selected.`
              : '.'}
          </p>
        </fieldset>
        <p id={hintId} className="admin-setting-field-hint">
          {meta.rangeHint ?? 'Choose at least one option.'}
        </p>
        {(meta.examples ?? []).length > 0 && (
          <ul id={examplesId} className="admin-setting-examples">
            {meta.examples.map((example) => <li key={example}>{example}</li>)}
          </ul>
        )}
        {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
      </div>
    );
  }

  if (editor.kind === 'boolean') {
    const parsedDraft = typeof draft === 'boolean' ? draft : parseBoolean(draft);
    const selected = parsedDraft === undefined ? '' : parsedDraft ? 'true' : 'false';
    const radioName = controlId;
    return (
      <div className="admin-setting-field">
        <fieldset
          className="admin-setting-choices admin-setting-boolean-choices"
          aria-label={`New value for ${label}`}
          aria-describedby={describedBy}
          aria-invalid={invalid ? 'true' : undefined}
          disabled={disabled}
        >
          <legend>New value</legend>
          <div className="admin-setting-choice-list">
            <label className="admin-setting-choice">
              <input
                id={controlId}
                type="radio"
                name={radioName}
                value="true"
                checked={selected === 'true'}
                aria-describedby={describedBy}
                onChange={() => onChange('true')}
              />
              <span>Yes</span>
            </label>
            <label className="admin-setting-choice">
              <input
                type="radio"
                name={radioName}
                value="false"
                checked={selected === 'false'}
                aria-describedby={describedBy}
                onChange={() => onChange('false')}
              />
              <span>No</span>
            </label>
          </div>
        </fieldset>
        <p id={hintId} className="admin-setting-field-hint">
          {meta.rangeHint ?? 'Choose Yes or No.'}
        </p>
        {meta.privacyNote && <p id={privacyId} className="admin-setting-privacy-note">{meta.privacyNote}</p>}
        {(meta.examples ?? []).length > 0 && (
          <ul id={examplesId} className="admin-setting-examples">
            {meta.examples.map((example) => <li key={example}>{example}</li>)}
          </ul>
        )}
        {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
      </div>
    );
  }

  return (
    <div className="admin-setting-field">
      <label htmlFor={controlId}>New value (JSON text)</label>
      <textarea
        id={controlId}
        aria-label={`New value (JSON text) for ${label}`}
        aria-describedby={describedBy}
        aria-invalid={invalid ? 'true' : undefined}
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        rows={editorRows(setting.value)}
        disabled={disabled}
        spellCheck="false"
      />
      <p id={hintId} className="admin-setting-field-hint">
        {meta.rangeHint ?? 'Enter JSON text that the settings service accepts for this setting.'}
      </p>
      {fieldError && <p id={errorId} className="admin-setting-field-error">{fieldError}</p>}
    </div>
  );
}
