// One filter state for the inline bar on Home and report pages and the
// top-bar scope popover: Company · Period · Currency. The reviewed
// CompanyPicker (company search/checkboxes, explicit All companies, paired
// posting dates) is reused by the top-bar popover; the compact bar opens the
// V3 modal dialog with the same shared draft. Currency is a view choice,
// never a conversion: Company currency is the selected company's own local
// currency; Group EUR is unavailable until an approved server-side
// conversion contract exists; Document currency is only offered inside
// individual reports; nothing is converted or summed here.
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  GROUP_EUR,
  companyMatches,
  countByCurrency,
  validIsoDate,
} from './contracts.js';

const FY2025_FROM = '2025-01-01';
const FY2025_TO = '2025-12-31';

function currencyCountText(companies, chosen, all) {
  if (!Array.isArray(companies) || !companies.some((company) => company.currency)) return '';
  const list = all ? companies : companies.filter((company) => chosen.includes(company.code));
  const counts = countByCurrency(list);
  if (counts.length === 0) return 'Selected by ISO currency: none selected';
  return `Selected by ISO currency: ${counts.map(({ currency, count }) => `${currency} ${count}`).join(' · ')}`;
}

function CompanyOption({ company, checked, disabled, onChange, describedBy }) {
  return (
    <>
      <label className="scope-option">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange}
          aria-describedby={describedBy} />
        <span>
          {company.code}{company.name ? ` · ${company.name}` : ''}
          {company.currency && <> <span className="company-iso" aria-hidden="true">· {company.currency}</span></>}
        </span>
      </label>
      {company.currency && (
        <span id={describedBy} className="visually-hidden">Local currency {company.currency}</span>
      )}
    </>
  );
}

function periodPresetOf(from, to) {
  if (!from && !to) return 'All dates';
  if (from === FY2025_FROM && to === FY2025_TO) return 'FY2025';
  return 'Custom';
}

// Empty strings mean "no range". ISO dates are compared as strings so the
// applied dates stay exactly as entered (no Date/timezone conversion).
export function scopeDraftFromView(view) {
  const codes = view?.companies && view.companies !== 'all'
    ? String(view.companies).split(',').map((code) => code.trim()).filter(Boolean)
    : [];
  const from = view?.from ?? '';
  const to = view?.to ?? '';
  return {
    all: view?.companies === 'all',
    chosen: codes,
    from,
    to,
    period: periodPresetOf(from, to),
    currency: view?.currency === 'document' ? 'document' : 'company',
  };
}

export function dateRangeError(from, to) {
  if (!from && !to) return '';
  if (!from || !to) return 'Enter both From and To dates, or leave both empty.';
  if (!validIsoDate(from) || !validIsoDate(to)) return 'Enter valid calendar dates as YYYY-MM-DD.';
  if (from > to) return 'The From date must be on or before the To date.';
  return '';
}

// Shared Apply gate for the popover picker and the V3 dialog: a draft with no
// company (and no explicit All companies), or an invalid custom date range,
// cannot be applied. The returned reason is used for the disabled state and
// the submit guard, so a click, Enter key or programmatic submit cannot bypass it.
export function applyBlockReason({ all = false, chosen = [], dateError = '' } = {}) {
  if (!all && !(Array.isArray(chosen) ? chosen.length : 0)) {
    return 'Choose at least one company, or choose All companies, to apply filters.';
  }
  return dateError || '';
}

// Plain reasons and summaries for the filter bar. Views must never present an
// unsupported filter as applied: a date-free or as-of report says Not applied,
// and Group EUR is always unavailable (no approved server-side conversion).
export function currencySummary(view, meta) {
  const mode = view?.currency === 'document' ? 'document' : 'company';
  const context = meta?.context ?? 'general';
  const modes = meta?.currencyModes ?? ['DOCUMENT', 'LOCAL'];
  const groupReason = GROUP_EUR.reason;
  if (context === 'report') {
    if (modes.length === 0) {
      return { value: 'Not applied — this report has no currency amounts', note: groupReason };
    }
    if (mode === 'document') {
      return modes.includes('DOCUMENT')
        ? {
          value: 'Document currency',
          note: `Document currency stays inside this report; currencies stay separate and no total is built across currencies. ${groupReason}`,
        }
        : { value: 'Not applied — document currency is not published for this report', note: groupReason };
    }
    return modes.includes('LOCAL')
      ? {
        value: 'Company currency',
        note: `The selected company's own local currency, shown per company and currency; never relabelled as Group EUR. ${groupReason}`,
      }
      : { value: 'Not applied — only document currency is published for this report', note: groupReason };
  }
  if (context === 'home') {
    if (mode === 'document') {
      return {
        value: 'Not applied — Document currency is an option inside individual reports',
        note: groupReason,
      };
    }
    if (!view?.companies) {
      return { value: 'Not applied — no company selected', note: groupReason };
    }
    if (view.companies !== 'all' && String(view.companies).split(',').filter(Boolean).length === 1) {
      return {
        value: 'Company currency',
        note: `The selected company's own local currency, never relabelled as Group EUR. ${groupReason}`,
      };
    }
    return {
      value: 'Not applied — Group EUR unavailable',
      note: `Company currencies stay separate per company; nothing is pooled. ${groupReason}`,
    };
  }
  return {
    value: mode === 'document' ? 'Document currency' : 'Company currency',
    note: groupReason,
  };
}

export function periodSummary(view, meta) {
  const hasDates = Boolean(view?.from && view?.to);
  const range = hasDates ? `${view.from} to ${view.to}` : null;
  const context = meta?.context ?? 'general';
  if (context === 'home') {
    return hasDates
      ? {
        value: `${range} (inclusive)`,
        note: 'Applied per measure: posting date for Invoiced, event month for Paid, PO document date for Committed. Open Commitment and fiscal periods are date-free; each panel names its basis.',
      }
      : {
        value: 'All dates (no date range applied)',
        note: 'No date range is selected; each measure applies its own date basis and says so in its panel.',
      };
  }
  if (context === 'report') {
    const semantics = meta?.dateSemantics;
    if (semantics === 'as-of') {
      return {
        value: 'Not applied — as-of snapshot',
        note: hasDates
          ? `The dashboard period (${range}) is not applied; this report uses its own as-of date shown beside the title.`
          : 'This snapshot uses its own as-of date shown beside the title; no dashboard period applies.',
      };
    }
    if (semantics === 'none' || !semantics) {
      const fiscal = (meta?.filters ?? []).includes('fiscal_year');
      return {
        value: fiscal ? 'Not applied — fiscal periods, not posting dates' : 'Not applied — no dashboard period',
        note: hasDates
          ? `The dashboard period (${range}) is not applied to this report.`
          : 'This report does not use a dashboard period.',
      };
    }
    const label = {
      'posting-date': 'Posting date',
      'event-month': 'Event month',
      'po-document-date': 'PO document date',
    }[semantics] ?? 'Period';
    return hasDates
      ? { value: `${label} · ${range} (inclusive)`, note: `Exact applied dates: ${view.from} to ${view.to}.` }
      : { value: `${label} · All dates`, note: 'No date range selected; no date filter is sent.' };
  }
  return hasDates
    ? { value: `${range} (inclusive)`, note: `Exact applied dates: ${view.from} to ${view.to}.` }
    : { value: 'All dates (no date range applied)', note: 'No date range selected.' };
}

// The reviewed company and date picker. Uncontrolled when no draft is passed
// (the popover keeps its existing self-contained behaviour); when the shell
// passes draft/onDraftChange, the inline bar and popover edit one shared draft
// separate from the applied view.
export function CompanyPicker({
  companies, view, onApply, draft: draftProp, onDraftChange, meta,
}) {
  const [internal, setInternal] = useState(() => scopeDraftFromView(view));
  const [query, setQuery] = useState('');
  const [formError, setFormError] = useState('');
  const errorId = useId();
  const groupReasonId = useId();
  const describedPrefix = useId();
  const applyReasonId = useId();
  const draft = draftProp ?? internal;
  const context = meta?.context ?? 'general';
  const allowDocument = context === 'report' && (meta?.currencyModes ?? []).includes('DOCUMENT');
  const chosen = draft.chosen ?? [];
  const all = Boolean(draft.all);
  const from = draft.from ?? '';
  const to = draft.to ?? '';
  const rangeError = dateRangeError(from, to);
  const dateError = formError || rangeError;
  const blockedReason = applyBlockReason({ all, chosen, dateError: rangeError });
  const currency = draft.currency === 'document' && allowDocument ? 'document' : 'company';
  const visible = companies.filter((company) => companyMatches(company, query));
  const currencyText = currencyCountText(companies, chosen, all);

  function update(patch) {
    const next = { ...draft, ...patch };
    if ('from' in patch || 'to' in patch) next.period = periodPresetOf(next.from ?? '', next.to ?? '');
    setFormError('');
    if (!draftProp) setInternal(next);
    onDraftChange?.(next);
  }

  const toggle = (code) => update({
    chosen: chosen.includes(code) ? chosen.filter((item) => item !== code) : [...chosen, code],
  });

  const submit = (event) => {
    event.preventDefault();
    if (blockedReason) {
      setFormError(blockedReason);
      return;
    }
    setFormError('');
    onApply({
      companies: all ? 'all' : chosen.join(','),
      from,
      to,
      currency: allowDocument && draft.currency === 'document' ? 'document' : 'company',
    });
  };

  return (
    <form className="scope-form" onSubmit={submit} aria-label="Report scope" noValidate>
      <fieldset className="company-options">
        <legend>Company</legend>
        <label className="scope-option all-option">
          <input type="checkbox" checked={all} onChange={(event) => update({ all: event.target.checked })} />
          <span>All companies I can access</span>
        </label>
        <label className="company-search">Search companies
          <input aria-label="Search companies" type="search" value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        {visible.length ? (
        <div className="company-list">
          {visible.map((company) => (
            <Fragment key={company.code}>
              <CompanyOption
                company={company}
                disabled={all}
                checked={all || chosen.includes(company.code)}
                onChange={() => toggle(company.code)}
                describedBy={company.currency ? `${describedPrefix}-${company.code}` : undefined}
              />
            </Fragment>
          ))}
        </div>
        ) : <p className="company-search-empty">No matching companies</p>}
        {currencyText && <p className="filter-hint" role="status">{currencyText}</p>}
      </fieldset>
      <fieldset className="date-options">
        <legend>Period</legend>
        <label>From <input aria-label="Posted from" type="date" value={from}
          required={!!to} aria-invalid={rangeError ? true : undefined}
          aria-describedby={rangeError ? errorId : undefined}
          onChange={(event) => update({ from: event.target.value })} /></label>
        <label>To <input aria-label="Posted to" type="date" value={to}
          required={!!from} aria-invalid={rangeError ? true : undefined}
          aria-describedby={rangeError ? errorId : undefined}
          onChange={(event) => update({ to: event.target.value })} /></label>
        {dateError && <p id={errorId} role="alert" className="inline-error date-error">{dateError}</p>}
      </fieldset>
      <fieldset className="currency-options">
        <legend>Currency</legend>
        <div className="currency-list">
          <label className="scope-option">
            <input type="radio" name="scope-currency" value="company" checked={currency === 'company'}
              onChange={() => update({ currency: 'company' })} />
            <span>Company currency</span>
          </label>
          <label className="scope-option currency-unavailable">
            <input type="radio" name="scope-currency" value="group-eur" disabled
              aria-describedby={groupReasonId} />
            <span>Group EUR</span>
          </label>
          {allowDocument && (
            <label className="scope-option">
              <input type="radio" name="scope-currency" value="document" checked={currency === 'document'}
                onChange={() => update({ currency: 'document' })} />
              <span>Document currency</span>
            </label>
          )}
        </div>
        <p id={groupReasonId} className="filter-hint currency-reason">
          Group EUR unavailable: no approved server-side conversion contract is available.
        </p>
        <p className="filter-hint">
          Currency is a view choice, not a conversion. No amounts are converted or summed in the browser.
        </p>
      </fieldset>
      <button className="button button-primary apply-scope" type="submit"
        disabled={Boolean(blockedReason)}
        aria-disabled={blockedReason ? 'true' : undefined}
        aria-describedby={blockedReason ? applyReasonId : undefined}
        title={blockedReason || undefined}
        style={blockedReason ? { cursor: 'not-allowed', opacity: 0.56 } : undefined}>
        Show <span className="visually-hidden">and apply filters</span><span aria-hidden="true"> →</span>
      </button>
      {blockedReason && <span id={applyReasonId} className="visually-hidden">{blockedReason}</span>}
    </form>
  );
}

function companySummary(view) {
  if (!view?.companies) return 'Not selected';
  if (view.companies === 'all') return 'All companies I can access';
  return view.companies.split(',').map((code) => code.trim()).filter(Boolean).join(', ');
}

// The V3 filter dialog: two columns (company list left, period and currency
// right), one capped scrolling list, presets that fill the dates and visible
// Apply filters / Cancel actions. The dialog edits the shared draft only;
// Apply hands the normalized values to the shell, while Cancel, Close and
// Escape discard the draft (FilterBar resets it from the applied view).
function FilterDialog({
  id, companies, error, draft, onDraftChange, onApply, onRetry, meta, onClose, initialFocus,
}) {
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const periodRef = useRef(null);
  const currencyRef = useRef(null);
  const [query, setQuery] = useState('');
  const [formError, setFormError] = useState('');
  const titleId = useId();
  const errorId = useId();
  const groupReasonId = useId();
  const describedPrefix = useId();
  const applyReasonId = useId();
  const context = meta?.context ?? 'general';
  const allowDocument = context === 'report' && (meta?.currencyModes ?? []).includes('DOCUMENT');
  const chosen = draft.chosen ?? [];
  const all = Boolean(draft.all);
  const from = draft.from ?? '';
  const to = draft.to ?? '';
  const period = ['All dates', 'FY2025', 'Custom'].includes(draft.period)
    ? draft.period
    : periodPresetOf(from, to);
  const currency = draft.currency === 'document' && allowDocument ? 'document' : 'company';
  const dateError = period === 'Custom' ? dateRangeError(from, to) : '';
  const shownError = dateError || formError;
  const blockedReason = applyBlockReason({ all, chosen, dateError });
  const list = Array.isArray(companies) ? companies : [];
  const visible = list.filter((company) => companyMatches(company, query));
  const currencyText = currencyCountText(list, chosen, all);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    const focusTarget = initialFocus === 'period' ? periodRef.current
      : initialFocus === 'currency' ? currencyRef.current
        : searchRef.current;
    (focusTarget ?? dialog.querySelector('button, input, select'))?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, [initialFocus]);

  function update(patch) {
    setFormError('');
    onDraftChange?.({ ...draft, ...patch });
  }

  function setPeriod(next) {
    if (next === 'FY2025') update({ period: 'FY2025', from: FY2025_FROM, to: FY2025_TO });
    else if (next === 'All dates') update({ period: 'All dates', from: '', to: '' });
    else update({ period: 'Custom' });
  }

  const toggle = (code) => update({
    chosen: chosen.includes(code) ? chosen.filter((item) => item !== code) : [...chosen, code],
  });

  function submit(event) {
    event.preventDefault();
    if (blockedReason) {
      setFormError(blockedReason);
      return;
    }
    setFormError('');
    let applyFrom = from;
    let applyTo = to;
    if (period === 'FY2025') { applyFrom = FY2025_FROM; applyTo = FY2025_TO; }
    if (period === 'All dates') { applyFrom = ''; applyTo = ''; }
    onApply?.({
      companies: all ? 'all' : chosen.join(','),
      from: applyFrom,
      to: applyTo,
      currency: allowDocument && currency === 'document' ? 'document' : 'company',
    });
  }

  return (
    <dialog id={id} ref={dialogRef} className="filter-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose?.(); }}>
      <form className="filter-dialog-form" onSubmit={submit} noValidate>
        <div className="filter-dialog-head">
          <div>
            <h2 id={titleId}>Dashboard filters</h2>
            <p className="muted">Nothing changes until you apply.</p>
          </div>
          <button type="button" className="filter-dialog-close" onClick={() => onClose?.()}>Close</button>
        </div>
        {error && <p role="alert" className="inline-error filter-dialog-error">{error.message}
          {typeof onRetry === 'function' && <> <button type="button" className="linkish" onClick={onRetry}>Retry</button></>}</p>}
        <div className="filter-dialog-grid">
          <fieldset className="filter-dialog-fieldset filter-dialog-company">
            <legend>Company</legend>
            <div className="filter-dialog-modes">
              <label className="scope-option">
                <input type="radio" name="filter-company-mode" value="all" checked={all}
                  onChange={() => update({ all: true })} />
                <span>All companies</span>
              </label>
              <label className="scope-option">
                <input type="radio" name="filter-company-mode" value="selected" checked={!all}
                  onChange={() => update({ all: false })} />
                <span>Selected companies</span>
              </label>
            </div>
            {companies === null && !error
              ? <p role="status" className="muted">Loading company codes…</p>
              : (
                <>
                  <div className="filter-dialog-modes">
                    <span className="muted" role="status">
                      {all ? `All ${list.length} accessible companies selected` : `${chosen.length} of ${list.length} selected`}
                    </span>
                    {!all && chosen.length > 0 && (
                      <button type="button" className="btn ghost sm" onClick={() => update({ chosen: [] })}>Clear</button>
                    )}
                  </div>
                  <label className="filter-dialog-search">
                    <span className="visually-hidden">Search companies</span>
                    <input ref={searchRef} aria-label="Search companies" type="search"
                      placeholder="Search company code, name or ISO currency" value={query}
                      onChange={(event) => setQuery(event.target.value)} />
                  </label>
                  {currencyText && <p className="filter-hint" role="status">{currencyText}</p>}
                  {visible.length ? (
                    <div className="company-list filter-company-list" role="group" aria-label="Companies">
                      {visible.map((company) => (
                        <Fragment key={company.code}>
                          <CompanyOption
                            company={company}
                            disabled={all}
                            checked={all || chosen.includes(company.code)}
                            onChange={() => toggle(company.code)}
                            describedBy={company.currency ? `${describedPrefix}-${company.code}` : undefined}
                          />
                        </Fragment>
                      ))}
                    </div>
                  ) : <p className="company-search-empty">No matching companies</p>}
                </>
              )}
          </fieldset>
          <div className="filter-dialog-side">
            <fieldset className="filter-dialog-fieldset filter-dialog-period">
              <legend>Period</legend>
              <label>
                <span>Period</span>
                <select ref={periodRef} aria-label="Period" value={period}
                  onChange={(event) => setPeriod(event.target.value)}>
                  <option value="All dates">All dates</option>
                  <option value="FY2025">FY2025</option>
                  <option value="Custom">Custom</option>
                </select>
              </label>
              {period === 'FY2025' && (
                <p className="filter-hint">{FY2025_FROM} to {FY2025_TO} (inclusive)</p>
              )}
              {period === 'Custom' && (
                <div className="date-options filter-dialog-dates">
                  <label>From <input aria-label="Posted from" type="date" value={from}
                    aria-invalid={dateError ? true : undefined}
                    aria-describedby={dateError ? errorId : undefined}
                    onChange={(event) => update({ from: event.target.value, period: 'Custom' })} /></label>
                  <label>To <input aria-label="Posted to" type="date" value={to}
                    aria-invalid={dateError ? true : undefined}
                    aria-describedby={dateError ? errorId : undefined}
                    onChange={(event) => update({ to: event.target.value, period: 'Custom' })} /></label>
                </div>
              )}
              {period === 'All dates' && <p className="filter-hint">No date range applied.</p>}
            </fieldset>
            <fieldset className="filter-dialog-fieldset filter-dialog-currency">
              <legend>Currency view</legend>
              <div className="currency-list">
                <label className="scope-option">
                  <input ref={currencyRef} type="radio" name="filter-currency" value="company"
                    checked={currency === 'company'} onChange={() => update({ currency: 'company' })} />
                  <span>Company currency</span>
                </label>
                <label className="scope-option currency-unavailable">
                  <input type="radio" name="filter-currency" value="group-eur" disabled
                    aria-describedby={groupReasonId} />
                  <span>Group EUR</span>
                </label>
                {allowDocument && (
                  <label className="scope-option">
                    <input type="radio" name="filter-currency" value="document"
                      checked={currency === 'document'} onChange={() => update({ currency: 'document' })} />
                    <span>Document currency</span>
                  </label>
                )}
              </div>
              <p id={groupReasonId} className="filter-hint currency-reason">
                Group EUR unavailable: no approved server-side conversion contract is available; amounts are never converted or combined.
              </p>
              <p className="filter-hint">
                Currency is a view choice, not a conversion. No amounts are converted or summed in the browser.
              </p>
            </fieldset>
          </div>
        </div>
        {shownError && <p id={errorId} role="alert" className="inline-error filter-dialog-error">{shownError}</p>}
        <div className="filter-dialog-foot">
          <button type="button" className="btn" onClick={() => onClose?.()}>Cancel</button>
          <button type="submit" className="btn primary"
            disabled={Boolean(blockedReason)}
            aria-disabled={blockedReason ? 'true' : undefined}
            aria-describedby={blockedReason ? applyReasonId : undefined}
            title={blockedReason || undefined}
            style={blockedReason ? { cursor: 'not-allowed', opacity: 0.56 } : undefined}>Apply filters</button>
          {blockedReason && <span id={applyReasonId} className="visually-hidden">{blockedReason}</span>}
        </div>
      </form>
    </dialog>
  );
}

// The visible compact filter bar: Company · Period · Currency. It shows only
// the applied view. Activating a segment or Edit filters opens the modal
// dialog; the editable draft lives in the shell until Apply updates the
// applied scope and data together, and Cancel / Close / Escape discard it.
export function FilterBar({
  companies, error, view, draft, onDraftChange, onApply, onRetry, meta, openSignal = 0,
}) {
  const currency = currencySummary(view, meta);
  const period = periodSummary(view, meta);
  const company = companySummary(view);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogFocus, setDialogFocus] = useState('company');
  const openerRef = useRef(null);
  const editRef = useRef(null);
  const dialogId = useId();

  // The palette's "Choose report scope" action opens this same compact dialog
  // on Home, where there is no top-bar scope trigger to compete with the bar.
  useEffect(() => {
    if (!openSignal) return;
    openerRef.current = editRef.current;
    setDialogFocus('company');
    setDialogOpen(true);
  }, [openSignal]);

  function openDialog(focus, event) {
    openerRef.current = event?.currentTarget ?? openerRef.current;
    setDialogFocus(focus);
    setDialogOpen(true);
  }

  function closeDialog() {
    setDialogOpen(false);
    onDraftChange?.(scopeDraftFromView(view));
    requestAnimationFrame(() => openerRef.current?.focus());
  }

  function handleApply(next) {
    setDialogOpen(false);
    onApply?.(next);
    requestAnimationFrame(() => openerRef.current?.focus());
  }

  return (
    <section className="card filter-bar" aria-label="Report filters">
      <div className="filter-bar-head">
        <div className="filter-bar-segments">
          <button type="button" className="filter-segment filter-segment-button"
            aria-haspopup="dialog" aria-expanded={dialogOpen}
            aria-controls={dialogOpen ? dialogId : undefined}
            onClick={(event) => openDialog('company', event)}>
            <span className="filter-segment-label">Company</span>
            <span className="filter-segment-value">{company}</span>
          </button>
          <button type="button" className="filter-segment filter-segment-button"
            aria-haspopup="dialog" aria-expanded={dialogOpen}
            aria-controls={dialogOpen ? dialogId : undefined}
            title={period.note}
            onClick={(event) => openDialog('period', event)}>
            <span className="filter-segment-label">Period</span>
            <span className="filter-segment-value">{period.value}</span>
          </button>
          <button type="button" className="filter-segment filter-segment-button"
            aria-haspopup="dialog" aria-expanded={dialogOpen}
            aria-controls={dialogOpen ? dialogId : undefined}
            title={currency.note}
            onClick={(event) => openDialog('currency', event)}>
            <span className="filter-segment-label">Currency</span>
            <span className="filter-segment-value">{currency.value}</span>
          </button>
        </div>
        <button ref={editRef} type="button" className="btn sm filter-bar-toggle"
          aria-haspopup="dialog" aria-expanded={dialogOpen}
          aria-controls={dialogOpen ? dialogId : undefined}
          onClick={(event) => openDialog('company', event)}>
          Edit filters
        </button>
      </div>
      {meta?.context !== 'home' && (
        <p className="filter-bar-note">Group EUR unavailable: no approved server-side conversion contract is available. Currency is a view choice, not a conversion.</p>
      )}
      {period.value.startsWith('Not applied') && <p className="filter-bar-note">{period.note}</p>}
      {dialogOpen && (
        <FilterDialog
          id={dialogId}
          companies={companies}
          error={error}
          draft={draft}
          onDraftChange={onDraftChange}
          onApply={handleApply}
          onRetry={onRetry}
          meta={meta}
          onClose={closeDialog}
          initialFocus={dialogFocus}
        />
      )}
    </section>
  );
}
