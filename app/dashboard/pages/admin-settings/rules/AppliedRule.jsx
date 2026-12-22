// Accessible "How this applies" disclosure for one setting. Shows the server
// consumer status, effective timing and consumer summary; local metadata is
// used only for the optional privacy warning.
import { useState } from 'react';
import { consumerStatusText, display, readableSettingValue } from './rules-client.js';

export default function AppliedRule({ setting, meta, panelId }) {
  const [open, setOpen] = useState(false);
  const label = display(setting.label);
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
            <dd>{consumerStatusText(setting.consumer_status)}</dd>
          </div>
          <div>
            <dt>When it takes effect</dt>
            <dd>{setting.effective_timing || 'Effect timing is not available.'}</dd>
          </div>
          <div>
            <dt>What reads it</dt>
            <dd>{setting.consumer_summary || 'Consumer details are not available.'}</dd>
          </div>
          <div>
            <dt>Default</dt>
            <dd>{readableSettingValue(setting, setting.default_value)}</dd>
          </div>
          {meta.privacyNote && (
            <div>
              <dt>Privacy approval</dt>
              <dd>{meta.privacyNote}</dd>
            </div>
          )}
        </dl>
      </section>
    </div>
  );
}
