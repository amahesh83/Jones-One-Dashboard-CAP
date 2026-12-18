// One filter state for the inline bar on Home and report pages and the
// top-bar scope popover: Company · Period · Currency. The reviewed
// CompanyPicker (company search/checkboxes, explicit All companies, paired
// posting dates) is reused by both controls; only its draft is shared.
// Currency is a view choice, never a conversion: Company currency is the
// selected company's own local currency; Group EUR is unavailable until an
// approved server-side conversion contract exists; Document currency is only
// offered inside individual reports; nothing is converted or summed here.
import { useId, useState } from 'react';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Empty strings mean "no range". ISO dates are compared as strings so the
// applied dates stay exactly as entered (no Date/timezone conversion).
export function scopeDraftFromView(view) {
  const codes = view?.companies && view.companies !== 'all'
    ? String(view.companies).split(',').map((code) => code.trim()).filter(Boolean)
    : [];
  return {
    all: view?.companies === 'all',
    chosen: codes,
    from: view?.from ?? '',
    to: view?.to ?? '',
    currency: view?.currency === 'document' ? 'document' : 'company',
  };
}

function validIsoDate(value) {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function dateRangeError(from, to) {
  if (!from && !to) return '';
  if (!from || !to) return 'Enter both From and To dates, or leave both empty.';
  if (!validIsoDate(from) || !validIsoDate(to)) return 'Enter valid calendar dates as YYYY-MM-DD.';
  if (from > to) return 'The From date must be on or before the To date.';
  return '';
}

// Plain reasons and summaries for the filter bar. Views must never present an
// unsupported filter as applied: a date-free or as-of report says Not applied,
// and Group EUR is always unavailable (no approved server-side conversion).
export function currencySummary(view, meta) {
  const mode = view?.currency === 'document' ? 'document' : 'company';
  const context = meta?.context ?? 'general';
  const modes = meta?.currencyModes ?? ['DOCUMENT', 'LOCAL'];
  const groupReason = 'Group EUR unavailable: no approved server-side conversion contract is available; amounts are never converted or combined in the browser.';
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
  const draft = draftProp ?? internal;
  const context = meta?.context ?? 'general';
  const allowDocument = context === 'report' && (meta?.currencyModes ?? []).includes('DOCUMENT');
  const chosen = draft.chosen ?? [];
  const all = Boolean(draft.all);
  const from = draft.from ?? '';
  const to = draft.to ?? '';
  const dateError = formError || dateRangeError(from, to);
  const currency = draft.currency === 'document' && allowDocument ? 'document' : 'company';
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? companies.filter((company) =>
      company.code.toLowerCase().includes(needle) || (company.name ?? '').toLowerCase().includes(needle))
    : companies;

  function update(patch) {
    const next = { ...draft, ...patch };
    setFormError('');
    if (!draftProp) setInternal(next);
    onDraftChange?.(next);
  }

  const toggle = (code) => update({
    chosen: chosen.includes(code) ? chosen.filter((item) => item !== code) : [...chosen, code],
  });

  const submit = (event) => {
    event.preventDefault();
    if (!all && !chosen.length) return;
    const error = dateRangeError(from, to);
    if (error) {
      setFormError(error);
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
            <label className="scope-option" key={company.code}>
              <input type="checkbox" disabled={all} checked={all || chosen.includes(company.code)}
                onChange={() => toggle(company.code)} />
              <span>{company.code}{company.name ? ` · ${company.name}` : ''}</span>
            </label>
          ))}
        </div>
        ) : <p className="company-search-empty">No matching companies</p>}
      </fieldset>
      <fieldset className="date-options">
        <legend>Period</legend>
        <label>From <input aria-label="Posted from" type="date" value={from}
          required={!!to} aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? errorId : undefined}
          onChange={(event) => update({ from: event.target.value })} /></label>
        <label>To <input aria-label="Posted to" type="date" value={to}
          required={!!from} aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? errorId : undefined}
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
      <button className="button button-primary apply-scope" type="submit" disabled={!all && !chosen.length}>
        Show <span className="visually-hidden">and apply filters</span><span aria-hidden="true"> →</span>
      </button>
    </form>
  );
}

function companySummary(view) {
  if (!view?.companies) return 'Not selected';
  if (view.companies === 'all') return 'All companies I can access';
  return view.companies.split(',').map((code) => code.trim()).filter(Boolean).join(', ');
}

// The visible inline filter bar: Company · Period · Currency. It shows only
// the applied view; the editable draft lives in CompanyPicker until Apply
// updates the applied scope and data together. While the top-bar popover is
// open the inline editor is omitted so there is never a second form.
export function FilterBar({
  companies, error, view, draft, onDraftChange, onApply, meta,
  editing, onEditingChange, hideEditor = false,
}) {
  const currency = currencySummary(view, meta);
  const period = periodSummary(view, meta);
  const company = companySummary(view);
  const editorId = useId();
  const editorOpen = Boolean(editing && !hideEditor);

  return (
    <section className="card filter-bar" aria-label="Report filters">
      <div className="filter-bar-head">
        <div className="filter-bar-segments">
          <div className="filter-segment">
            <span className="filter-segment-label">Company</span>
            <span className="filter-segment-value">{company}</span>
          </div>
          <div className="filter-segment">
            <span className="filter-segment-label">Period</span>
            <span className="filter-segment-value" title={period.note}>{period.value}</span>
          </div>
          <div className="filter-segment">
            <span className="filter-segment-label">Currency</span>
            <span className="filter-segment-value" title={currency.note}>{currency.value}</span>
          </div>
        </div>
        <button type="button" className="btn sm filter-bar-toggle"
          aria-expanded={editorOpen}
          aria-controls={editorOpen ? editorId : undefined}
          onClick={() => onEditingChange?.(!editorOpen)}>
          {editorOpen ? 'Close filters' : 'Edit filters'}
        </button>
      </div>
      <p className="filter-bar-note">Group EUR unavailable: no approved server-side conversion contract is available. Currency is a view choice, not a conversion.</p>
      {period.value.startsWith('Not applied') && <p className="filter-bar-note">{period.note}</p>}
      {editorOpen && (
        <div id={editorId} className="filter-editor">
          {error && <p role="alert" className="inline-error">{error.message}</p>}
          {companies
            ? (
              <CompanyPicker
                companies={companies}
                view={view}
                draft={draft}
                onDraftChange={onDraftChange}
                onApply={onApply}
                meta={meta}
              />
            )
            : !error && <p role="status" className="muted">Loading company codes…</p>}
        </div>
      )}
    </section>
  );
}
