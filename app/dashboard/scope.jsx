// One filter state for the inline bar on Home and report pages and the
// top-bar scope popover: Company · Period · Currency. The reviewed
// CompanyPicker (company search/checkboxes, explicit All companies, paired
// posting dates) is reused by the top-bar popover; the compact bar opens the
// V3 modal dialog with its own local draft copied from the applied view.
// Currency is a view choice, never a conversion: Company currency is the
// selected company's own local currency; Group EUR is unavailable until an
// approved server-side conversion contract exists; Document currency is only
// offered inside individual reports; nothing is converted or summed here.
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  canonicalCompanyCodes,
  companyMatches,
  countByCurrency,
  validIsoDate,
} from './contracts.js';
import { reportingSummaryLabel } from './company-first/model.js';
import { savedHomeCompany } from './home-next/layout.js';
import { resolveTabTarget } from './focus-trap.js';
import { datedText } from './date-format.js';
import { EurSwitch } from './eur-parts.jsx';
import { EUR_NO_AMOUNTS, EUR_TOOLTIP } from './eur-view.js';

const NOT_IN_EUR_YET = 'Group EUR is not on this page yet. Its figures are in company or document currency.';
// Project figures are in one currency as SAP stores it, so neither the choice nor "not on this page yet" applies.
const STORED_IN_EUR = 'These figures are in EUR as SAP stores them. The Group EUR choice does not change them.';
const FY2025_FROM = '2025-01-01';
const FY2025_TO = '2025-12-31';

function browserLocalStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function currentHostName() {
  try {
    return globalThis.location?.hostname || 'local';
  } catch {
    return 'local';
  }
}

export function periodPresetDates(period) {
  if (period === 'FY2025') return { from: FY2025_FROM, to: FY2025_TO };
  if (period === 'All dates') return { from: '', to: '' };
  return null;
}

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

export function periodPresetOf(from, to) {
  if (!from && !to) return 'All dates';
  if (from === FY2025_FROM && to === FY2025_TO) return 'FY2025';
  return 'Custom';
}

// Empty strings mean "no range". ISO dates are compared as strings so the
// applied dates stay exactly as entered (no Date/timezone conversion).
// `previous` is the last specific selection: an applied All companies view keeps
// it in the draft, so switching back to Selected companies restores it.
export function scopeDraftFromView(view, previous = []) {
  const codes = view?.companies && view.companies !== 'all'
    ? String(view.companies).split(',').map((code) => code.trim()).filter(Boolean)
    : [];
  const from = view?.from ?? '';
  const to = view?.to ?? '';
  return {
    all: view?.companies === 'all',
    chosen: view?.companies === 'all' ? [...previous] : codes,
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

function readChosen(chosen) {
  if (!Array.isArray(chosen)) return { codes: [], valid: false };
  const codes = [];
  for (const item of chosen) {
    if (typeof item !== 'string' || item.trim() === '') return { codes: [], valid: false };
    const code = item.trim();
    if (!codes.includes(code)) codes.push(code);
  }
  return { codes, valid: true };
}

// Shared Apply gate for the popover picker and the V3 dialog: a draft with no
// company (and no explicit All companies), or an invalid custom date range,
// cannot be applied. The returned reason is used for the disabled state and
// the submit guard, so a click, Enter key or programmatic submit cannot bypass it.
export function applyBlockReason({ all = false, chosen = [], dateError = '' } = {}) {
  const { codes, valid } = readChosen(chosen);
  if (!all && (!valid || codes.length === 0)) {
    return 'Choose at least one company, or choose All companies, to apply filters.';
  }
  return dateError || '';
}

// Resolve one submitted draft to the four approved scope keys. Returns null
// for an empty selection, invalid/half/reversed dates or a company outside
// the freshly loaded authorised list; an empty selection never becomes All.
// Currency is a view choice only and document currency needs report support.
export function nextScopeView(draft, { allowDocument = false, companies = null } = {}) {
  if (!draft || typeof draft !== 'object') return null;
  const all = draft.all === true;
  const { codes, valid } = readChosen(draft.chosen);
  if (!all && (!valid || codes.length === 0)) return null;
  const preset = periodPresetDates(draft.period);
  const from = preset ? preset.from : (typeof draft.from === 'string' ? draft.from.trim() : '');
  const to = preset ? preset.to : (typeof draft.to === 'string' ? draft.to.trim() : '');
  if (dateRangeError(from, to)) return null;
  if (Array.isArray(companies)) {
    const available = new Set(canonicalCompanyCodes(companies.map((company) => company?.code)));
    if (all) {
      if (available.size === 0) return null;
    } else if (codes.some((code) => !available.has(code.toUpperCase()))) {
      return null;
    }
  }
  return {
    companies: all ? 'all' : codes.join(','),
    from,
    to,
    currency: allowDocument && draft.currency === 'document' ? 'document' : 'company',
  };
}

function currencyCountForView(view, companies) {
  if (!Array.isArray(companies) || !view?.companies) return null;
  const wanted = view.companies === 'all'
    ? null
    : new Set(String(view.companies).split(',').map((code) => code.trim().toUpperCase()).filter(Boolean));
  const selected = wanted === null
    ? companies
    : companies.filter((company) => wanted.has(String(company?.code ?? '').trim().toUpperCase()));
  if (selected.length === 0) return null;
  const counts = countByCurrency(selected);
  if (counts.length === 0) return null;
  return { count: counts.length };
}

function companyCurrencySummary(view, companies, { singleNote, multiNote }) {
  const info = currencyCountForView(view, companies);
  if (info && info.count > 1) {
    return {
      value: `Company currencies · ${info.count} currencies kept separate`,
      note: multiNote,
    };
  }
  return { value: 'Company currency', note: singleNote };
}

// Plain reasons and summaries for the filter bar. Views must never present an
// unsupported filter as applied, but a working company-currency selection is
// never called "Not applied": multiple currencies are named and kept separate.
// The segment title carries only one concise explanation; the dialog keeps the
// fuller accessible Group EUR explanation.
export function currencySummary(view, meta, companies = null) {
  const mode = view?.currency === 'document' ? 'document' : 'company';
  const context = meta?.context ?? 'general';
  const modes = meta?.currencyModes ?? ['DOCUMENT', 'LOCAL'];
  if (context === 'report') {
    // Project totals are stored in one currency by SAP; no choice on this bar changes them.
    if (meta?.pageId === 'project-costs') {
      return { value: 'EUR as SAP stores it', note: 'The currency choice does not apply to project figures.' };
    }
    if (modes.length === 0) {
      return {
        value: 'Not applied — this report has no currency amounts',
        note: EUR_NO_AMOUNTS,
      };
    }
    if (mode === 'document') {
      return modes.includes('DOCUMENT')
        ? {
          value: 'Document currency',
          note: 'Document currency stays inside this report; currencies stay separate.',
        }
        : {
          value: 'Not applied — document currency is not published for this report',
          note: 'Group EUR unavailable; document currency is not published for this report.',
        };
    }
    return modes.includes('LOCAL')
      ? companyCurrencySummary(view, companies, {
        singleNote: "Each company's own local currency; Group EUR is unavailable.",
        multiNote: 'Company currencies stay separate; Group EUR is unavailable.',
      })
      : {
        value: 'Not applied — only document currency is published for this report',
        note: 'Group EUR unavailable; only document currency is published for this report.',
      };
  }
  if (context === 'home') {
    if (mode === 'document') {
      return {
        value: 'Not applied — Document currency is an option inside individual reports',
        note: 'Document currency is an option inside individual reports.',
      };
    }
    if (!view?.companies) {
      return {
        value: 'Not applied — no company selected',
        note: 'No company is selected; Group EUR is unavailable.',
      };
    }
    // A working company-currency selection is never reported as Not applied:
    // single/one-ISO selections stay "Company currency"; distinct currencies
    // are named and kept separate.
    return companyCurrencySummary(view, companies, {
      singleNote: "Each company's own local currency; Group EUR is unavailable.",
      multiNote: 'Company currencies stay separate; Group EUR is unavailable.',
    });
  }
  if (mode === 'document') {
    return { value: 'Document currency', note: 'Document currency stays inside supported reports.' };
  }
  return companyCurrencySummary(view, companies, {
    singleNote: "Each company's own local currency; Group EUR is unavailable.",
    multiNote: 'Company currencies stay separate; Group EUR is unavailable.',
  });
}

export function periodSummary(view, meta) {
  const hasDates = Boolean(view?.from && view?.to);
  const range = hasDates ? `${datedText(view.from)} to ${datedText(view.to)}` : null;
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
    if (semantics === 'data-load') {
      return {
        value: 'Not applied — data as loaded',
        note: hasDates
          ? `The dashboard period (${range}) is not applied; the load time of this report's data is shown beside the title.`
          : 'The load time of this data is shown beside the title; no dashboard period applies.',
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
      ? { value: `${label} · ${range} (inclusive)`, note: `Exact applied dates: ${range}.` }
      : { value: `${label} · All dates`, note: 'No date range selected; no date filter is sent.' };
  }
  return hasDates
    ? { value: `${range} (inclusive)`, note: `Exact applied dates: ${range}.` }
    : { value: 'All dates (no date range applied)', note: 'No date range selected.' };
}

// The reviewed company and date picker. Uncontrolled when no draft is passed
// (the popover keeps its existing self-contained behaviour); when the shell
// passes draft/onDraftChange, the inline bar and popover edit one shared draft
// separate from the applied view.
export function CompanyPicker({
  companies, view, onApply, draft: draftProp, onDraftChange, meta, groupEur = null,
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
  // Group EUR is chosen through the shell's one currency choice, on pages that support it (the area pages here).
  const groupSupported = context === 'area' && Boolean(groupEur?.supported);
  const groupChosen = groupSupported && Boolean(groupEur?.chosen);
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
    const next = nextScopeView({ ...draft, period: '', from, to }, {
      allowDocument,
      companies,
    });
    if (!next) {
      setFormError(blockedReason || 'Choose at least one company, or choose All companies, to apply filters.');
      return;
    }
    setFormError('');
    onApply(next);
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
            <input type="radio" name="scope-currency" value="company" checked={currency === 'company' && !groupChosen}
              onChange={() => { update({ currency: 'company' }); if (groupSupported) groupEur?.onChange?.(false); }} />
            <span>Company currency</span>
          </label>
          <label className={`scope-option${groupSupported ? '' : ' currency-unavailable'}`}>
            <input type="radio" name="scope-currency" value="group-eur" disabled={!groupSupported}
              checked={groupChosen}
              aria-describedby={!groupSupported ? groupReasonId : undefined}
              onChange={() => { if (groupSupported) { update({ currency: 'company' }); groupEur?.onChange?.(true); } }} />
            <span>Group EUR</span>
          </label>
          {allowDocument && (
            <label className="scope-option">
              <input type="radio" name="scope-currency" value="document" checked={currency === 'document' && !groupChosen}
                onChange={() => { update({ currency: 'document' }); if (groupSupported) groupEur?.onChange?.(false); }} />
              <span>Document currency</span>
            </label>
          )}
        </div>
        <p id={groupReasonId} className="filter-hint currency-reason">
          {groupSupported
            ? 'Group EUR shows every amount in EUR from the server’s converted figures. No amounts are converted or summed in the browser.'
            : 'Group EUR unavailable: no approved server-side conversion contract.'}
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

// Short enough for one button: a few codes by name, more as a count.
function companyChoiceLabel(view, companies) {
  if (!view?.companies) return 'Not selected';
  const codes = view.companies === 'all' ? null : companySummary(view).split(', ');
  if (!codes) return Array.isArray(companies) ? `All ${companies.length} companies` : 'All companies';
  return codes.length > 3 ? `${codes.length} companies` : codes.join(', ');
}

function companySummary(view) {
  if (!view?.companies) return 'Not selected';
  if (view.companies === 'all') return 'All companies I can access';
  return view.companies.split(',').map((code) => code.trim()).filter(Boolean).join(', ');
}

// The V3 filter dialog: two columns (company list left, period and currency
// right), one capped scrolling list, presets that fill the dates and visible
// Apply filters / Cancel actions. It edits only the local draft; Apply hands
// the normalized values to the shell, while Cancel, Close and Escape discard
// the draft and return focus to the trigger.
function FilterDialog({
  id, companies, error, draft, draftTouched = false, onDraftChange, onApply, onRetry, meta, onClose, initialFocus,
  groupEur = null,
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
  const groupSupported = Boolean(groupEur?.supported);
  const chosen = draft.chosen ?? [];
  const all = Boolean(draft.all);
  const from = draft.from ?? '';
  const to = draft.to ?? '';
  const period = ['All dates', 'FY2025', 'Custom'].includes(draft.period)
    ? draft.period
    : periodPresetOf(from, to);
  const currency = draft.currency === 'group-eur' && groupSupported ? 'group-eur'
    : draft.currency === 'document' && allowDocument ? 'document' : 'company';
  const dateError = period === 'Custom' ? dateRangeError(from, to) : '';
  const shownError = dateError || formError;
  const list = Array.isArray(companies) ? companies : [];
  // Quick Home company choice: only a saved home company still in the authorised list; none or lost access hides it.
  const homeCompany = savedHomeCompany(browserLocalStorage(), currentHostName(), list);
  // AUD-43: nothing can be checked against a list that has not arrived, so Apply
  // waits for it and says so instead of refusing the choice.
  let waiting = '';
  if (!Array.isArray(companies)) {
    waiting = error ? 'The company list could not be loaded, so filters cannot be applied.'
      : 'The company list is still loading.';
  }
  const blockedReason = waiting || applyBlockReason({ all, chosen, dateError });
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

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog?.open) return;
      const action = resolveTabTarget(dialog, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) action.target.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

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
    const next = nextScopeView({ ...draft, period }, { allowDocument, companies: list });
    if (!next) {
      setFormError(blockedReason || 'Choose at least one company, or choose All companies, to apply filters.');
      return;
    }
    setFormError('');
    onApply?.(next);
    if (groupSupported) groupEur?.onChange?.(currency === 'group-eur');
  }

  return (
    <dialog id={id} ref={dialogRef} className="filter-dialog" aria-labelledby={titleId}
      data-draft-touched={draftTouched ? 'true' : undefined}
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
                    {homeCompany && (
                      <button type="button" className="btn ghost sm"
                        onClick={() => update({ all: false, chosen: [homeCompany] })}>Home company</button>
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
                <p className="filter-hint">{datedText(FY2025_FROM)} to {datedText(FY2025_TO)} (inclusive)</p>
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
                <label className={`scope-option${groupSupported ? '' : ' currency-unavailable'}`}>
                  <input type="radio" name="filter-currency" value="group-eur" checked={currency === 'group-eur'}
                    disabled={!groupSupported}
                    aria-describedby={groupSupported ? undefined : groupReasonId}
                    onChange={() => update({ currency: 'group-eur' })} />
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
                {groupSupported
                  ? 'Group EUR is converted and totalled by the server at the administrator’s rate type.'
                  : 'Group EUR unavailable: no approved server-side conversion contract is available; amounts are never converted or combined.'}
              </p>
              <p className="filter-hint">
                {groupSupported
                  ? 'Group EUR amounts are converted and totalled by the server; the browser never converts or adds amounts.'
                  : 'Currency is a view choice, not a conversion. No amounts are converted or summed in the browser.'}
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
// the applied view. Activating a segment or Edit filters copies the applied
// view into a local dialog draft; the draft is separate from the applied state
// and from the shell's async saved-scope restore, so a restore or an unrelated
// rerender never replaces an open draft or closes the dialog. Apply updates
// the applied scope and data together; Cancel / Close / Escape discard the
// draft and return focus to the trigger. Optional reporting and coverage props
// render the approved Company First summary without adding another fetch.
export function FilterBar({
  companies, error, view, draft: draftProp, onDraftChange, onApply, onRetry, meta, openSignal = 0,
  reporting = null, coverage = null, onReviewCoverage, previousCompanies, choices = false, groupEur = null,
}) {
  const controlled = draftProp !== undefined && draftProp !== null;
  const [dialogDraft, setDialogDraft] = useState(() => scopeDraftFromView(view));
  const [dialogTouched, setDialogTouched] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogFocus, setDialogFocus] = useState('company');
  const openerRef = useRef(null);
  const editRef = useRef(null);
  const dialogId = useId();
  const draft = controlled ? draftProp : dialogDraft;
  const currency = currencySummary(view, meta, companies);
  const period = periodSummary(view, meta);
  const company = companySummary(view);
  const reportingInfo = reporting ?? meta?.reporting ?? null;
  const reportingLabel = reportingInfo && Number.isInteger(reportingInfo.count) && reportingInfo.count >= 0
    ? reportingSummaryLabel(reportingInfo)
    : '';
  const partial = Boolean(coverage && coverage.partial);
  const coverageLabel = partial
    ? (coverage.label || `${coverage.missingCount ?? 'Some'} ${coverage.missingCount === 1 ? 'company is' : 'companies are'} missing data`)
    : '';

  // The palette's "Choose report scope" action opens this same compact dialog
  // on Home, where there is no top-bar scope trigger to compete with the bar.
  const draftForView = (source, previous = previousCompanies) => {
    const next = scopeDraftFromView(source, previous);
    return groupEur?.supported && groupEur?.chosen ? { ...next, currency: 'group-eur' } : next;
  };
  useEffect(() => {
    if (!openSignal) return;
    openerRef.current = editRef.current;
    setDialogFocus('company');
    if (!dialogOpen) {
      const next = draftForView(view);
      setDialogDraft(next);
      setDialogTouched(false);
      if (controlled) onDraftChange?.(next);
    }
    setDialogOpen(true);
  }, [openSignal]);

  function openDialog(focus, event) {
    openerRef.current = event?.currentTarget ?? openerRef.current;
    if (!dialogOpen) {
      // Opening always starts from the applied state, never a stale draft.
      const next = draftForView(view);
      setDialogDraft(next);
      setDialogTouched(false);
      if (controlled) onDraftChange?.(next);
    }
    setDialogFocus(focus);
    setDialogOpen(true);
  }

  function changeDraft(next) {
    setDialogTouched(true);
    if (controlled) onDraftChange?.(next);
    else setDialogDraft(next);
  }

  function closeDialog() {
    setDialogOpen(false);
    setDialogTouched(false);
    const reset = draftForView(view);
    if (controlled) onDraftChange?.(reset);
    else setDialogDraft(reset);
    requestAnimationFrame(() => openerRef.current?.focus());
  }

  function handleApply(next) {
    const nextDraft = scopeDraftFromView(next);
    if (groupEur?.supported && groupEur?.chosen) nextDraft.currency = 'group-eur';
    setDialogOpen(false);
    setDialogTouched(false);
    if (controlled) onDraftChange?.(nextDraft);
    else setDialogDraft(nextDraft);
    onApply?.(next);
    requestAnimationFrame(() => openerRef.current?.focus());
  }

  const dialog = dialogOpen && (
    <FilterDialog
      id={dialogId}
      companies={companies}
      error={error}
      draft={draft}
      draftTouched={dialogTouched}
      onDraftChange={changeDraft}
      onApply={handleApply}
      onRetry={onRetry}
      meta={meta}
      groupEur={groupEur}
      onClose={closeDialog}
      initialFocus={dialogFocus}
    />
  );

  // The new Home's compact layout: the same state, dialog and checks, shown as three choices.
  if (choices) {
    return (
      <div className="filter-choices" role="region" aria-label="Report filters">
        <button ref={editRef} type="button" className="filter-choice"
          aria-haspopup="dialog" aria-expanded={dialogOpen}
          aria-controls={dialogOpen ? dialogId : undefined}
          onClick={(event) => openDialog('company', event)}>
          <span className="visually-hidden">Companies: </span>{companyChoiceLabel(view, companies)}
        </button>
        <button type="button" className="filter-choice"
          aria-haspopup="dialog" aria-expanded={dialogOpen}
          aria-controls={dialogOpen ? dialogId : undefined}
          title={period.note}
          onClick={(event) => openDialog('period', event)}>
          <span className="visually-hidden">Period: </span>{view?.from && view?.to ? period.value : 'All dates'}
        </button>
        <EurSwitch value={groupEur?.chosen && groupEur.supported ? 'eur' : 'company'} available={Boolean(groupEur?.supported)}
          onChange={(next) => groupEur?.onChange?.(next === 'eur')} />
        {groupEur?.chosen && !groupEur.supported && <p className="filter-bar-note" role="note">{meta?.pageId === 'project-costs' ? STORED_IN_EUR : NOT_IN_EUR_YET}</p>}
        {dialog}
      </div>
    );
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
            title={groupEur?.chosen && groupEur.supported ? EUR_TOOLTIP : currency.note}
            onClick={(event) => openDialog('currency', event)}>
            <span className="filter-segment-label">Currency</span>
            <span className="filter-segment-value">{groupEur?.chosen && groupEur.supported ? 'Group EUR' : currency.value}</span>
          </button>
          {reportingLabel && (
            <div className="filter-segment">
              <span className="filter-segment-label">Reporting</span>
              <span className="filter-segment-value">{reportingLabel}</span>
            </div>
          )}
        </div>
        <button ref={editRef} type="button" className="btn sm filter-bar-toggle"
          aria-haspopup="dialog" aria-expanded={dialogOpen}
          aria-controls={dialogOpen ? dialogId : undefined}
          onClick={(event) => openDialog('company', event)}>
          Edit filters
        </button>
      </div>
      {/* A page that shows EUR has its own switch; one that does not says so while EUR is chosen. */}
      {meta?.pageId === 'project-costs' ? groupEur?.chosen && <p className="filter-bar-note" role="note">{STORED_IN_EUR}</p>
        : groupEur?.chosen && !groupEur.supported ? <p className="filter-bar-note" role="note">{NOT_IN_EUR_YET}</p>
        : !groupEur?.supported && meta?.context !== 'home' && (
          <p className="filter-bar-note">Group EUR unavailable: no approved server-side conversion contract.</p>
        )}
      {partial && (
        <p className="filter-bar-note filter-bar-warning" role="status">
          {coverageLabel}
          {typeof onReviewCoverage === 'function' && <> <button type="button" className="btn sm" onClick={onReviewCoverage}>Review coverage</button></>}
        </p>
      )}
      {period.value.startsWith('Not applied') && <p className="filter-bar-note">{period.note}</p>}
      {dialog}
    </section>
  );
}
