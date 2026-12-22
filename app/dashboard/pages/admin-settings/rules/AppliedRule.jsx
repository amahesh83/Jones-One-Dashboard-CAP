// Accessible "How this applies" disclosure for one setting. Explains the
// consumer and effective timing in plain English without claiming an effect
// the repository does not prove.
import { useState } from 'react';
import { display, isQuarantined, QUARANTINE_REASON } from './rules-client.js';

export default function AppliedRule({ setting, meta, panelId }) {
  const [open, setOpen] = useState(false);
  const label = display(setting.label);
  const quarantined = isQuarantined(setting.name);
  return (
    <div className="admin-setting-explanation">
      <button
        type="button"
        className="admin-setting-explanation-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span>How this applies</span>
        <span className="admin-setting-explanation-icon" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <section
        id={panelId}
        className="admin-setting-explanation-panel"
        aria-label={`How this applies: ${label}`}
        hidden={!open}
      >
        <h4>Effect and timing</h4>
        <dl className="admin-setting-explanation-list">
          <div>
            <dt>Status</dt>
            <dd>{meta.statusDetail}</dd>
          </div>
          <div>
            <dt>When it takes effect</dt>
            <dd>{quarantined ? QUARANTINE_REASON : meta.timing}</dd>
          </div>
          <div>
            <dt>What reads it</dt>
            <dd>{meta.consumer}</dd>
          </div>
          <div>
            <dt>Default and override</dt>
            <dd>{meta.defaultText}</dd>
          </div>
          {meta.privacyNote && (
            <div>
              <dt>Privacy approval</dt>
              <dd>{meta.privacyNote}</dd>
            </div>
          )}
        </dl>
        {quarantined && (
          <p className="admin-setting-explanation-caveat">
            Read-only for compatibility. No report reads this setting, and no edit control is shown.
          </p>
        )}
      </section>
    </div>
  );
}
