// Standard report notes: a short definition and the calculation disclosure for every registered
// page id (app/dashboard/registry.js). Pure data and helpers only: no imports, no React, no DOM
// and no service calls, so Node tests can import it directly.
//
// Report definitions are the same plain-English sentences the Reports library shows
// (REPORT_DEFINITIONS in app/dashboard/library.jsx); test/report-notes.test.js reads that file
// and fails if the two ever drift apart. Every calculation statement is sourced from
// docs/measures/*.md, the service .cds files under srv/ and the page code; an unknown value is
// written as the explicit "Not available in the repository" below rather than guessed.

export const NOT_AVAILABLE = 'Not available in the repository';

// Shown beside every supplier class breakdown: its amounts can add up to more than the Invoiced total.
export const SUPPLIER_CLASS_ORIGIN_NOTE = 'Includes any invoice lines of unknown origin, which the Invoiced total leaves out.';

export const CALCULATION_LABELS = {
  valuation: 'Valuation',
  exclusions: 'Exclusions',
  dateRule: 'Date rule',
  asOf: 'As of',
};

/** @typedef {{ valuation: string, exclusions: string, dateRule: string, asOf: string }} CalculationNotes */
/** @typedef {{ definition: string, calculation: CalculationNotes }} ReportNotes */

/** @type {Record<string, ReportNotes>} */
export const REPORT_NOTES = {
  invoiced: {
    definition: 'Supplier invoices signed and net of tax, with credit memos and linked reversals netted, by posting date; PO and non-PO origins stay separate.',
    calculation: {
      valuation: 'Supplier invoices signed and net of tax, with credit memos and exact linked reversals netted; PO-based and non-PO invoices are kept as separate origins. Document currency is what the supplier billed and local currency is the company\'s own; each currency is totalled on its own and nothing is converted.',
      exclusions: 'Only posted invoice documents count; down payments are not invoices, and special G/L lines never reach Invoiced. PO invoices come from purchase order history and non-PO invoices from invoice verification and finance postings; lines in another company\'s local currency or with unmatched or foreign-company receipt links are excluded and counted with a reason.',
      dateRule: 'Invoice posting date; the selected range is inclusive.',
      asOf: 'Published data version; the page shows the first and last posting dates covered.',
    },
  },
  paid: {
    definition: 'Supplier cash payments from cleared payment documents, with reversals on their own dates; non-cash, unclassified and down-payment amounts stay separate.',
    calculation: {
      valuation: 'Gross vendor payment amounts from the source ledger, kept exactly by document and local basis and currency; each currency is grouped independently and nothing is converted or totalled across currencies. Net Paid is withheld.',
      exclusions: 'ZR clearing groups and open payments on account are excluded; down payments, posting-key-21 non-cash and unclassified settlements stay in separate classes and out of the Paid total.',
      dateRule: 'Event month: explicit partial payments use the payment posting date, ordinary cleared payments use the clearing date falling back to the payment posting date, and reversals use the linked reversal date.',
      asOf: 'Published data version; the page shows the first and last published payment months.',
    },
  },
  'invoice-timing': {
    definition: 'The lag in days between an unambiguous goods receipt posting date and the invoice posting date; ambiguous invoices are unscored and counted separately.',
    calculation: {
      valuation: 'Counts and median days only: invoice lag is the invoice posting date minus the supplied unambiguous goods receipt posting date in calendar days; no amounts or currencies are calculated.',
      exclusions: 'Ambiguous multi-receipt invoices are unscored and counted separately; a pair missing either date is unknown and kept outside the median; negative lags remain signed exceptions.',
      dateRule: 'Whole UTC calendar days between valid YYYY-MM-DD dates; a missing date, including 00000000, is unknown, not zero days.',
      asOf: 'Coverage gives the load time per company; the snapshot version pins Groups and exports.',
    },
  },
  intercompany: {
    definition: 'What the companies of the group booked as bought from and sold to one another, pair by pair; not certified to SAP.',
    calculation: {
      valuation: 'Invoice lines in document currency, added up for each pair of companies, with totals in company currency. Goods and services alone are compared. A pair agrees when the difference is at most 100 or 0.1% of the larger side (proposed).',
      exclusions: 'Dividends, loans, other accounts, migration entries and lines whose nature is not known are shown apart and never compared. Migration entries are open items carried over from another system, not trade of the year; they stay in Invoiced. Reversed documents are left out. A company without a posting in the load cannot be compared.',
      dateRule: 'The documents of the loaded year, by posting date; a month is the posting month. There is no date filter.',
      asOf: 'The report is as of its load and is shown with its publication date. A changed list of migration document types shows after the next load.',
    },
  },
  'payables-ageing': {
    definition: 'Open supplier invoice items aged by posting date into whole-day buckets, with amounts already net of cash and credits through the supplied as-of date; not certified to SAP.',
    calculation: {
      valuation: 'Published aggregate buckets by company, basis, currency and age bucket with exact totals and line counts; amounts preserve their input sign and exact currency precision, and currencies and amount bases are never combined. Aggregate publication only, with no reference numeric parity claim.',
      exclusions: 'Only documents of the loaded year are included, so unpaid invoices from earlier years are missing. Cleared items do not contribute; absent ageing groups stay absent rather than zero; explicitly controlled empty company/basis/currency slices remain coverage only. Publication stores aggregate buckets and count coverage, not invoice-item keys. Full as-of reconstruction from payment, credit and clearing events is not implemented; due-date ageing is not implemented; AR scope is unclear.',
      dateRule: 'Whole days from invoice posting date to the supplied as-of date in inclusive buckets 0-30, 31-60, 61-90 and 91+. The age basis is a required setting with no default; only posting date is supported today, and Finance decision 0.9 must set the invoice-age basis before use.',
      asOf: 'The as-of date and age basis are shown exactly as published on each coverage and group row; neither is defaulted or inferred. When no age basis is published the page shows Finance basis decision pending.',
    },
  },
  'recoverable-money': {
    definition: 'Possible duplicate supplier invoices and unused supplier credits and advances, listed for Finance to check; document currency only, indicative and not certified to SAP.',
    calculation: {
      valuation: 'Possible duplicate invoice groups compare normal vendor items per accounting document in document currency; possible credits and advances are open debit items with exact amounts. Server totals stay separate by company, category and currency and are never added across currencies or companies.',
      exclusions: 'Reversal-linked documents, blank invoice references, mixed supplier or currency documents, net-zero or non-positive documents, cleared items, down-payment requests and other special G/L items are excluded and counted in coverage. Items without a supplier are excluded and counted. These are possible items only; nothing is confirmed.',
      dateRule: 'As-of snapshot: vendor items and accounting documents posted on or before the as-of date; open means not cleared on or before it. A duplicate group needs posting dates within the inclusive window of the group\'s first document',
      asOf: 'As-of date is shown from the published coverage rows and is never defaulted by the page. The dashboard date range is not applied.',
    },
  },
  committed: {
    definition: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
    calculation: {
      valuation: 'Signed PO and scheduling agreement line values in document and company local currency, with returns negated; exact decimal amounts are not converted or totalled across currencies.',
      exclusions: 'Only the configured Committed categories and states are included; contracts, RFQs and held lines stay out. A deleted line contributes only the consumed value recorded before deletion, or zero when none.',
      dateRule: 'PO document date, including both boundary dates; the range does not filter posting date.',
      asOf: 'Published data version; the page shows the first and last PO document dates covered.',
    },
  },
  'commitment-ageing': {
    definition: 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
    calculation: {
      valuation: 'Open commitment per PO line from the open commitment rule, grouped by document or local basis, company, currency, category and age bucket; returns are negative and currencies are never combined or converted.',
      exclusions: 'Closed or deleted lines are zero; open lines older than 730 days or dated in the future are counted outside the look-back window and reported separately.',
      dateRule: 'Whole UTC calendar days from the PO document date to the configured workspace business date, in inclusive buckets 0-30, 31-60, 61-90 and 91+.',
      asOf: 'Snapshot at the workspace business date; Coverage gives the time zone and look-back days. The computer clock is never used.',
    },
  },
  'open-commitment': {
    definition: 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
    calculation: {
      valuation: 'Remaining obligation per PO line and currency basis: received less invoiced when delivery is complete, otherwise net value less invoiced; each line is floored at zero then returns are negated; document and local currencies stay separate with no conversion.',
      exclusions: 'Deleted lines, lines with a final invoice and lines with no invoice expected contribute zero; an over-invoiced line is floored at zero and cannot reduce another line.',
      dateRule: 'No date dimension: no date range applies and no covered dates are published.',
      asOf: 'Published data version only; open commitment has no date dimension and no covered date range.',
    },
  },
  received: {
    definition: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
    calculation: {
      valuation: 'Each goods receipt event is valued at the current PO price (quantity times PO net price divided by price unit), not the SAP-posted receipt value; document and local currencies are kept separate with no fallback field or fallback rate. Credits subtract and debits add.',
      exclusions: 'A receipt that cannot be valued (blank PO currency, no usable PO rate, or receipt history currency not the company currency) is listed, never counted and never silently dropped; a line outside the PO ledger eligibility or listed as unknown category is out.',
      dateRule: 'Posting date; the optional scope range filters the posting date inclusively, and exports use the same scope dates.',
      asOf: 'Published data version (Events.version).',
    },
  },
  'po-counts': {
    definition: 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
    calculation: {
      valuation: 'Counts only: distinct PO documents and eligible PO ledger lines by company, plus distinct ORDERED PO documents by company, supplier and currency; no amounts or currency basis.',
      exclusions: 'Only the configured Committed categories and states count; contracts, RFQs and held lines stay out. Deleted lines remain eligible in company counts, while deleted PO items are excluded from vendor ORDERED counts.',
      dateRule: 'PO document date, inclusive bounds in the measure; the dashboard date range is ignored and the service publication coverage dates are shown per row.',
      asOf: 'Publication coverage dates, from and to, per row.',
    },
  },
  'po-overview': {
    definition: 'Purchase-order counts, open commitment, commitment ageing and lifecycle statuses, each shown from its own service at its own version.',
    calculation: {
      valuation: 'Four independent published datasets on one screen: PO counts (counts only), open commitment, commitment ageing and lifecycle status groups; each card shows its own service\'s exact figures and no cross-service total is calculated.',
      exclusions: 'Each dataset keeps its own report\'s inclusion rules; lifecycle statuses are independent per PO line and per invoice and are never collapsed into one sequence.',
      dateRule: 'Each card follows its own date rule; the dashboard date range is not applied to any card.',
      asOf: 'Per card: PO counts coverage dates, commitment ageing business date snapshot, and open commitment and lifecycle publication-defined versions.',
    },
  },
  people: {
    definition: 'PR and PO documents counted separately on the published document-date basis (not a creation date), grouped by company, document kind, creator classification and document currency; business classification figures are a floor and amounts stay in the document currency.',
    calculation: {
      valuation: 'PR and PO document counts and exact document-currency amounts grouped by company, document kind, creator class and currency; business is a floor, other class totals are exact, and amounts are not converted or rounded.',
      exclusions: 'Without any technical key there is no technical or business split and no zero class figure: every creator is listed as unclassified when creator display is on, and otherwise only an unavailable state and the in-scope document count are returned; unmatched creators stay unclassified; duplicate documents and conflicting classes are refused.',
      dateRule: 'Date basis: PO document date (EKKO.BEDAT), ordered inclusive; the measure groups by each company publication period, from its first to its last date. The dashboard date range is ignored, and no creation timestamp or last-change date is used.',
      asOf: 'Company publication period, from and to, in Coverage.',
    },
  },
  'project-costs': {
    definition: 'Draft: revenue, actual cost and margin of each project by project, WBS element and cost element, not consolidated for sales and costs between group companies.',
    calculation: {
      valuation: 'Amounts as SAP stores them in its project totals, in the controlling area currency. Revenue is posted revenue, actual cost is posted cost, margin is revenue less actual cost, and margin % is margin over revenue. Commitment is shown apart and is in no margin.',
      exclusions: 'Statistical postings are left out. A project is listed when it had a posting or commitment in the loaded fiscal year. Commitment is what is dated up to that year, its fiscal years added up; later years are not read. Contract value, costs to come and a projected margin are not included.',
      dateRule: 'Fiscal years: from the start of the project to the end of the loaded year, and the loaded year by itself. The dashboard date range is ignored.',
      asOf: 'The data load of the published version.',
    },
  },
  'down-payment-summary': {
    definition: 'Down payment chain measures by company and currency, with the certified running total shown separately from the period measures.',
    calculation: {
      valuation: 'Seven signed period measures per subcontract chain, company and document currency, VAT excluded; amounts are exact decimal strings from the source ledger and the Certified running total is reported separately, never added to the period measures.',
      exclusions: 'Only vendor subcontract chains count; status 2 postings are excluded; a chain failing Certified = Awaiting release + Released is flagged as an identity break, excluded from aggregate measures, and shown with zero measure values and a diagnostic reason.',
      dateRule: 'Period measures use each posting\'s own posting date inside the selected period; the Certified running total has its own from and through dates.',
      asOf: 'Coverage gives the period dates and the running-total dates per company; the snapshot version pins Coverage, Groups and exports.',
    },
  },
  'dpc-chain-list': {
    definition: 'Every published down payment chain with its period measures, and the certified running total shown separately.',
    calculation: {
      valuation: 'Seven signed period measures and a separate Certified running total per published chain, company and document currency; amounts are VAT excluded and document currency only, with exact decimal values.',
      exclusions: 'Every published chain is shown; rows with missing or non-unique chain identity are flagged and still shown; an identity break keeps zero measure values with a diagnostic reason and is excluded from aggregate measures.',
      dateRule: 'No date field is carried on chain rows; chains show the published snapshot\'s period measures and running total.',
      asOf: 'Published data version pins rows and export; no as-of date is returned.',
    },
  },
  'supplier-classes': {
    definition: 'Invoiced spend split into exclusive supplier classes by basis, company and currency; credits and reversals stay signed and unknown suppliers remain unclassified.',
    calculation: {
      valuation: 'Invoiced spend grouped into six exclusive supplier classes (CREDITOR, SUBCONTRACTOR, INTERNAL_EMPLOYEE, INTERCOMPANY, PROVISIONAL_OTHER, UNCLASSIFIED) for each basis, company and currency; amounts are exact signed decimals and credits and reversals stay signed.',
      exclusions: 'Each invoice row contributes once to exactly one class; a missing supplier key stays Unclassified; intercompany is exclusive and identified by the IC supplier-key prefix; supplier-key mapping is not certified to SAP.',
      dateRule: 'Invoice posting date, inclusive range; the selected date range applies to the Invoiced summary and supplierSpend.',
      asOf: 'Published data version from the Invoiced summary; supplierSpend is pinned to that same version.',
    },
  },
  'supplier-po-counts': {
    definition: 'Distinct ordered purchase orders counted separately for each company, supplier and currency.',
    calculation: {
      valuation: 'Counts only: distinct ORDERED purchase orders per company, supplier and currency from the PO counts Vendors read; no amounts are calculated.',
      exclusions: 'Deleted PO items are excluded from vendor ORDERED counts; supplier names are withheld for roles without name access.',
      dateRule: 'Publication coverage dates, from and to, are shown per row; the dashboard date range is ignored.',
      asOf: 'Publication coverage dates, from and to, per row.',
    },
  },
  'fiscal-trend': {
    definition: 'Invoiced amounts assigned to each company fiscal period by its own fiscal calendar, with currencies compared separately and missing prior periods left unknown.',
    calculation: {
      valuation: 'Published fiscal period totals by company, fiscal year, fiscal period, basis, currency and origin; amounts are exact decimals shown as returned with no conversion or cross-currency total.',
      exclusions: 'Each company uses its own fiscal-year variant and configured period boundaries; special periods 13-16 have no date range and are assigned only from an explicit period key; a date outside configured coverage has no period; missing numbered periods are shown as unknown, not zero.',
      dateRule: 'Posting dates map into the inclusive ordinary fiscal periods configured for the company\'s fiscal-year variant; the dashboard date range is not applied.',
      asOf: 'Period rows carry a data version; no as-of date is returned.',
    },
  },
  'invoiced-by-company': {
    definition: 'Invoiced totals for each company from the invoiced summary, one bar set per currency with PO and No PO origins kept separate.',
    calculation: {
      valuation: 'Invoiced totals from the invoiced summary per company, basis, currency and origin (PO or No PO); exact amounts are shown as returned and nothing is converted or combined across companies or currencies.',
      exclusions: 'Same population as Invoiced: posted invoice documents, signed and net of tax, with credit memos and linked reversals netted; summary rows only, with no line detail.',
      dateRule: 'Invoice posting date, inclusive range; the selected date range applies to invoice posting date.',
      asOf: 'Published data version; the page shows the first and last posting dates covered.',
    },
  },
  allocation: {
    definition: 'Selected planned purchase order line amounts split across their planned account lines once, with exact shares, assignment keys and unassigned rows kept visible.',
    calculation: {
      valuation: 'Published shares are exact decimal strings from the allocation build; each line amount is split once in proportion to positive account-line shares using half-even rounding at the currency precision, with any remainder assigned to the largest share (first account line on a tie). Companies, bases and currencies stay separate and no total is combined across them.',
      exclusions: 'A line with no account lines is published once as an unassigned row carrying its full amount; a line with no account-assignment object (with or without a G/L account) is conserved with blank assignment keys and counted as an unassigned account line exception; a line without a G/L account that names an order, cost centre or network is refused before publication. Account lines with zero or negative chosen weights are refused under the accepted Option A strict rule.',
      dateRule: 'No date dimension: allocation shares come from the planned purchase order lines and the dashboard date range is not applied.',
      asOf: 'Published data version only; the allocation views have no as-of date or covered date range.',
    },
  },
  information: {
    definition: 'Measure definitions, worked examples and the currency policy: how each figure is counted and what the app does with currencies today.',
    calculation: {
      valuation: 'Reference content only: measure definitions, invented worked examples and the currency policy text; no report figure is calculated on this page, and the service says the cross-currency view is off until evidence.',
      exclusions: 'No rows are filtered or excluded here; measure status and metadata are shown as returned and missing fields are shown as Not available.',
      dateRule: 'No date or company scope applies; the page is a global reference and its metadata is not version-pinned.',
      asOf: 'The measure list gives the live version, when it went live and the time of its load; metadata is not version-pinned.',
    },
  },
  'data-feeds': {
    definition: 'The data-feed catalogue, run and publish controls, and diagnostics: which stored tables have been loaded, from which loads, how many rows and when.',
    calculation: {
      valuation: 'Metadata and counts only: per stored table loads, last load id and source, rows in the last load and timestamps; run panels show load status and progress; no business amount is calculated.',
      exclusions: 'Only what the load tables and diagnostics hold is shown; raw SAP table row content is not included and table approval status is not reported; diagnostics list the first 20 records per measure and the newest run\'s problem groups.',
      dateRule: 'No company or date scope filters the catalogue; runs returns the 20 newest runs, newest first.',
      asOf: 'last_loaded_at and last_good_at feed metadata; run timestamps.',
    },
  },
  snapshots: {
    definition: 'Snapshot versions per published measure: the live version, live-since time, and the history of checked and failed versions.',
    calculation: {
      valuation: 'Version metadata only: live version, live_since, previous version, rollback targets and up to 20 newest versions with status, problem group names, staged_at and loaded_at; no amounts are shown.',
      exclusions: 'History is limited to the 20 newest versions per measure; problem lists carry group names only, never amounts; the rollback action exists on the service but this page does not call it.',
      dateRule: 'No company or date filter; times are live_since, staged_at and loaded_at in version history rows.',
      asOf: 'live_since, staged_at and loaded_at in version history rows.',
    },
  },
  'admin-rules': {
    definition: 'The read-only report rules catalogue: every registered rule with its area, report or topic, type, use, responsible team and plain-English meaning, with eligible existing settings linked to Admin Settings.',
    calculation: {
      valuation: 'Catalogue metadata only: each rule is shown from the rules catalogue response with its ID, class, area, group, steward, label, summary, help, consumer status, editable flag and, for existing settings, current and default JSON values; no report figure is calculated.',
      exclusions: 'Global read-only catalogue for admins only; dashboard company and posting-date selections do not filter it, and register prose (status, disposition and consumer summary) appears only as notes that may be out of date rather than current status or action. Missing or contradictory eligibility stays read-only, and unsupported values are shown as unavailable.',
      dateRule: 'No company or date filter applies to the catalogue; the rules list has no as-of date, and existing setting values are shown as returned when the catalogue was loaded.',
      asOf: NOT_AVAILABLE,
    },
  },
  'admin-settings': {
    definition: 'The registered settings catalogue: every setting with its current value, default, who changed it and when, and editors to set or reset it.',
    calculation: {
      valuation: 'Setting values only: current JSON text, default value, is_default flag, changed_by and changed_at per registered setting; no business figure is calculated.',
      exclusions: 'Global settings only; dashboard company and posting-date selections do not filter them; a value the measure would refuse is refused by the service and changes and resets are audited server-side.',
      dateRule: 'No company or date filter; changed_at is the time of the last change to a setting.',
      asOf: NOT_AVAILABLE,
    },
  },
  'users-access': {
    definition: 'Who may use the app, as what role and for which companies; admins edit roles, enable or disable users and set company grants.',
    calculation: {
      valuation: 'Access directory only: user ids, roles (viewer, analyst, technical, admin), enabled state and company grants; no business figures; accounts and passwords stay with the sign-in service.',
      exclusions: 'Sign-in accounts and passwords are managed by the sign-in service, not by this app; admins can assign only companies they hold themselves and the admin role only to ids in the jod.admins deployment setting; nobody changes their own role or disables themselves and one enabled admin always remains.',
      dateRule: 'No company scope or date filter on the directory; roles and grants are current values.',
      asOf: NOT_AVAILABLE,
    },
  },
};

/** Look up the notes for a page id. Unknown or non-string ids return null. */
export function notesFor(id) {
  if (typeof id !== 'string' || id === '') return null;
  return Object.hasOwn(REPORT_NOTES, id) ? REPORT_NOTES[id] : null;
}

/** True when an entry has a non-empty definition and all four calculation strings. */
function completeNotes(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.definition !== 'string' || entry.definition.trim() === '') return false;
  const calculation = entry.calculation;
  if (!calculation || typeof calculation !== 'object') return false;
  return Object.keys(CALCULATION_LABELS)
    .every((key) => typeof calculation[key] === 'string' && calculation[key].trim() !== '');
}

/**
 * The one short plain-English sentence shown under a report page title.
 * It is the shared definition itself, so the title line, the Reports library
 * and the Definition dialog stay one source and cannot drift apart.
 * Unknown or incomplete ids return null.
 */
export function titleLineFor(id) {
  const notes = notesFor(id);
  if (!completeNotes(notes)) return null;
  return notes.definition.trim();
}

/**
 * Return the ids from `ids` that have no complete notes, in first-seen order without duplicates.
 * Unknown or non-string ids are reported as missing too.
 */
export function missingNotes(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const missing = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!completeNotes(notesFor(id))) missing.push(id);
  }
  return missing;
}

/** Labelled calculation lines for the standard disclosure block, in fixed label order. */
export function calculationLines(idOrNotes) {
  const notes = typeof idOrNotes === 'string' ? notesFor(idOrNotes) : idOrNotes;
  if (!completeNotes(notes)) return [];
  return Object.entries(CALCULATION_LABELS).map(([key, label]) => ({
    label,
    text: notes.calculation[key],
  }));
}

// ---------------------------------------------------------------------------
// Shared report shell metadata (Jones One target, section 7).
// Pure labels and rules used by report-frame.jsx and report-status.jsx so the
// header, status and coverage wording stay in one place and can be unit tested.
// Nothing here invents a figure, converts a currency or claims Group EUR.
// ---------------------------------------------------------------------------

// The dateSemantics values recorded in app/dashboard/registry.js. A report
// with no declared basis is never shown as if a dashboard date applied.
export const DATE_SEMANTICS_LABELS = Object.freeze({
  'posting-date': 'Posting date',
  'po-document-date': 'PO document date',
  'event-month': 'Event month',
  'as-of': 'As-of snapshot',
  'data-load': 'Data loaded',
  none: 'No dashboard date filter',
});

const DATE_RULES = Object.freeze({
  'posting-date': 'The selected dates apply to the posting date; both bounds are inclusive.',
  'po-document-date': 'The selected dates apply to the PO document date; both bounds are inclusive.',
  'event-month': 'The selected dates map to event months (YYYY-MM); both month bounds are inclusive.',
  'as-of': 'The report uses its own as-of snapshot; dashboard dates are not applied.',
  'data-load': 'The report shows the data as it was loaded; dashboard dates are not applied.',
  none: 'No dashboard date range applies to this report.',
});

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isIsoDate(value) {
  const match = ISO_DATE.exec(String(value ?? ''));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Real date semantics for the report header and definition dialog.
 * Returns { id, label, applied, text, note }. Dates are only reported as
 * applied when both valid inclusive bounds are present. As-of and date-free
 * reports say the dashboard dates are not applied.
 */
export function dateSemanticsFor(semantics, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const from = cleanText(opts.from);
  const to = cleanText(opts.to);
  const asOf = cleanText(opts.asOf);
  const rawFiscalYear = opts.fiscalYear;
  const fiscalYear = typeof rawFiscalYear === 'number' && Number.isFinite(rawFiscalYear)
    ? String(rawFiscalYear)
    : cleanText(rawFiscalYear);
  const id = typeof semantics === 'string' && Object.hasOwn(DATE_SEMANTICS_LABELS, semantics) ? semantics : null;
  if (!id) {
    return {
      id: null,
      label: 'Date basis not declared',
      applied: false,
      text: 'No date basis is declared for this report.',
      note: '',
    };
  }
  const label = cleanText(opts.label) || DATE_SEMANTICS_LABELS[id];
  if (id === 'as-of') {
    const snapshot = asOf || 'published snapshot';
    const note = from && to
      ? `Dashboard dates ${from} to ${to} are not applied; this report uses its own as-of snapshot.`
      : 'Dashboard dates are not applied; this report uses its own as-of snapshot.';
    return { id, label, applied: false, text: `${label} · ${snapshot}`, note };
  }
  if (id === 'data-load') {
    const loaded = asOf || 'load time not returned';
    return { id, label, applied: false, text: `${label} · ${loaded}`,
      note: 'Dashboard dates are not applied; this report shows the data as it was loaded.' };
  }
  if (id === 'none') {
    const text = fiscalYear ? `${label} · fiscal year ${fiscalYear}` : label;
    const note = from || to
      ? 'Dashboard dates are not applied to this report.'
      : 'No dashboard date range applies to this report.';
    return { id, label, applied: false, text, note };
  }
  if (!from && !to) {
    return {
      id,
      label,
      applied: false,
      text: `${label} · All dates`,
      note: 'No date range is selected; no date filter is sent.',
    };
  }
  if (!from || !to) {
    return {
      id,
      label,
      applied: false,
      text: `${label} · Not applied (enter both From and To dates)`,
      note: 'An incomplete date range cannot be applied.',
    };
  }
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) {
    return {
      id,
      label,
      applied: false,
      text: `${label} · Not applied (invalid date range)`,
      note: 'An invalid date range cannot be applied.',
    };
  }
  return {
    id,
    label,
    applied: true,
    text: `${label} · ${from} to ${to} inclusive`,
    note: DATE_RULES[id],
  };
}

// Company code currency versus document currency. Group EUR is never an option:
// there is no approved server-side conversion contract (README rule 7).
export const GROUP_EUR_NOTE = 'Company code currency only. Group EUR is unavailable: no approved server conversion contract exists, and amounts are never converted or combined in the browser.';

export const CURRENCY_BASIS_OPTIONS = Object.freeze([
  { value: 'company', label: 'Company' },
  { value: 'document', label: 'Document' },
]);

/**
 * Which currency basis control a report supports, from its declared
 * currencyModes (DOCUMENT / LOCAL). Returns one of:
 *   { kind: 'segmented', value, options, ... }  both bases published
 *   { kind: 'tag', value, label, ... }          only one basis published
 *   { kind: 'none', value: null, label, ... }   no monetary amounts
 */
export function basisControl({ currencyModes, value, stated } = {}) {
  // A report whose figures are in more than one currency at once says which, and offers no switch.
  if (stated) return { kind: 'tag', value: 'stated', label: stated.label, options: [], note: stated.note };
  const modes = (Array.isArray(currencyModes) ? currencyModes : [])
    .filter((mode) => mode === 'DOCUMENT' || mode === 'LOCAL');
  const selected = value === 'document' || value === 'DOCUMENT' ? 'document' : 'company';
  if (modes.length === 0) {
    return {
      kind: 'none',
      value: null,
      label: 'Currency does not apply to this report',
      options: [],
      note: 'No amounts in this report',
    };
  }
  if (modes.includes('DOCUMENT') && modes.includes('LOCAL')) {
    return {
      kind: 'segmented',
      value: selected,
      label: 'Currency basis',
      options: CURRENCY_BASIS_OPTIONS.map((option) => ({ ...option })),
      note: GROUP_EUR_NOTE,
    };
  }
  if (modes.includes('DOCUMENT')) {
    return { kind: 'tag', value: 'document', label: 'Document currency', options: [], note: GROUP_EUR_NOTE };
  }
  return { kind: 'tag', value: 'company', label: 'Company currency', options: [], note: GROUP_EUR_NOTE };
}

// Service and publication states. Each state is worded distinctly: a valid
// published zero is never shown as missing data and missing data is never shown
// as zero (README rule 6).
export const SERVICE_STATE_INFO = Object.freeze({
  loading: { label: 'Loading', role: 'status', tone: 'info', retryable: false },
  ready: { label: 'Published', role: 'status', tone: 'good', retryable: false },
  zero: { label: 'Published zero', role: 'status', tone: 'neutral', retryable: false },
  'no-activity': { label: 'No activity', role: 'status', tone: 'neutral', retryable: false },
  'no-match': { label: 'No match', role: 'status', tone: 'neutral', retryable: false },
  partial: { label: 'Partial coverage', role: 'status', tone: 'warn', retryable: false },
  'missing-currency': { label: 'Currency not available', role: 'status', tone: 'warn', retryable: false },
  unpublished: { label: 'Not published', role: 'status', tone: 'warn', retryable: false },
  held: { label: 'Latest refresh held', role: 'status', tone: 'warn', retryable: false },
  stale: { label: 'Stale data', role: 'status', tone: 'warn', retryable: false },
  'outside-period': { label: 'Outside published period', role: 'status', tone: 'warn', retryable: false },
  'access-denied': { label: 'Access denied', role: 'alert', tone: 'error', retryable: false },
  'sign-in': { label: 'Sign-in required', role: 'alert', tone: 'error', retryable: false },
  'version-changed': { label: 'Version changed', role: 'alert', tone: 'error', retryable: true },
  error: { label: 'Error', role: 'alert', tone: 'error', retryable: true },
});

const SERVICE_STATE_ALIASES = Object.freeze({
  'valid-zero': 'zero',
  'published-zero': 'zero',
  'not-published': 'unpublished',
  incomplete: 'partial',
  'incomplete-coverage': 'partial',
  denied: 'access-denied',
  accessDenied: 'access-denied',
  versionChanged: 'version-changed',
});

function versionText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return cleanText(value);
}

/**
 * Wording for one service/publication state. Returns
 * { id, label, text, role, tone, retryable }; an unrecognised state is reported
 * as status unknown rather than guessed as ready or zero.
 */
export function serviceStateFor(state, meta = {}) {
  const info = meta && typeof meta === 'object' ? meta : {};
  const raw = typeof state === 'string' ? state : '';
  const id = Object.hasOwn(SERVICE_STATE_INFO, raw)
    ? raw
    : (Object.hasOwn(SERVICE_STATE_ALIASES, raw) ? SERVICE_STATE_ALIASES[raw] : null);
  const version = versionText(info.version ?? info.dataVersion);
  const lastGoodVersion = versionText(info.lastGoodVersion ?? info.lastGoodVersionText ?? info.version);
  const lastGoodAt = cleanText(info.lastGoodAt ?? info.lastGoodAtText);
  const reporting = info.reporting ?? info.reportingCount;
  const total = info.total ?? info.totalCount;
  const hasCounts = Number.isFinite(Number(reporting)) && Number.isFinite(Number(total));
  let computed;
  if (id === 'loading') computed = 'Loading…';
  else if (id === 'ready') computed = version ? `Published data · version ${version}.` : 'Published data.';
  else if (id === 'zero') computed = 'Published zero: this selection is covered and the published result is zero.';
  else if (id === 'no-activity') computed = 'No activity is recorded in this selection.';
  else if (id === 'no-match') computed = 'No rows match the current filters. This does not change the published scope.';
  else if (id === 'partial') computed = hasCounts ? `Incomplete coverage: reporting ${Number(reporting)} of ${Number(total)}.` : 'Incomplete coverage: not every authorised company or date is published.';
  else if (id === 'missing-currency') computed = 'Currency is not published or does not apply for this selection.';
  else if (id === 'unpublished') computed = 'Not published for this selection. Missing publication is not an empty result and does not mean zero.';
  else if (id === 'held') {
    computed = lastGoodVersion
      ? `Latest refresh held — showing version ${lastGoodVersion}${lastGoodAt ? ` (${lastGoodAt})` : ''}.`
      : `Latest refresh held — showing the last good version${lastGoodAt ? ` (${lastGoodAt})` : ''}.`;
  } else if (id === 'stale') computed = `Showing a previous version${version ? ` (version ${version})` : ''}; refresh to load the latest published version.`;
  else if (id === 'outside-period') computed = 'Outside the published period; no data is shown for the selected dates.';
  else if (id === 'access-denied') computed = 'Access denied for this selection.';
  else if (id === 'sign-in') computed = 'Your session has expired. Sign in again.';
  else if (id === 'version-changed') computed = 'The data has changed since this view was loaded. Refresh to load the latest version.';
  else if (id === 'error') computed = 'The report could not be loaded from the service.';
  else {
    return {
      id: 'unknown',
      label: 'Status unknown',
      text: 'No published status is reported for this selection.',
      role: 'status',
      tone: 'neutral',
      retryable: false,
    };
  }
  const custom = cleanText(info.message);
  const text = custom || computed;
  const entry = SERVICE_STATE_INFO[id];
  return {
    id,
    label: entry.label,
    text,
    role: info.role === 'alert' || entry.role === 'alert' ? (info.role ?? entry.role) : entry.role,
    tone: entry.tone,
    retryable: entry.retryable,
  };
}

const COVERAGE_STATE_LABELS = Object.freeze({
  ready: 'Published',
  published: 'Published',
  zero: 'Published zero',
  'no-data': 'No activity',
  partial: 'Partial coverage',
  'wrong-period': 'Outside selected period',
  unpublished: 'Unpublished',
  missing: 'Missing from publication',
  'missing-currency': 'Currency not available',
  denied: 'Access denied',
  error: 'Unavailable',
});

/** Plain label for one per-company coverage state; unknown states stay unknown. */
export function coverageStateLabel(state) {
  return typeof state === 'string' && Object.hasOwn(COVERAGE_STATE_LABELS, state)
    ? COVERAGE_STATE_LABELS[state]
    : 'Unknown status';
}

// Geometry helpers for shared report charts. They only size a bar or segment;
// every displayed number comes from the caller as an exact string.
export function barWidthPercent(value, max) {
  const number = Number(value);
  const largest = Number(max);
  if (!Number.isFinite(number) || !Number.isFinite(largest) || number <= 0 || largest <= 0) return 0;
  return Math.min(100, Math.round((number / largest) * 10000) / 100);
}

export function shareWidthPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(100, Math.round(number * 10000) / 100);
}
