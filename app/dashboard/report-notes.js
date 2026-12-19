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
      asOf: 'Published data version; the summary returns covered_from and covered_to for the covered posting dates.',
    },
  },
  paid: {
    definition: 'Vendor cash payments from cleared payment documents, with reversals on their own dates; non-cash, unclassified and down-payment amounts stay separate.',
    calculation: {
      valuation: 'Gross vendor payment amounts from the source ledger, kept exactly by document and local basis and currency; each currency is grouped independently and nothing is converted or totalled across currencies. Net Paid is withheld.',
      exclusions: 'ZR clearing groups and open payments on account are excluded; down payments, posting-key-21 non-cash and unclassified settlements stay in separate classes and out of the Paid total.',
      dateRule: 'Event month: explicit partial payments use the payment posting date, ordinary cleared payments use the clearing date falling back to the payment posting date, and reversals use the linked reversal date.',
      asOf: 'Published data version; the summary returns covered_from and covered_to as the first and last published event months.',
    },
  },
  'invoice-timing': {
    definition: 'The lag in days between an unambiguous goods receipt posting date and the invoice posting date; ambiguous invoices are unscored and counted separately.',
    calculation: {
      valuation: 'Counts and median days only: invoice lag is the invoice posting date minus the supplied unambiguous goods receipt posting date in calendar days; no amounts or currencies are calculated.',
      exclusions: 'Ambiguous multi-receipt invoices are unscored and counted separately; a pair missing either date is unknown and kept outside the median; negative lags remain signed exceptions.',
      dateRule: 'Whole UTC calendar days between valid YYYY-MM-DD dates; a missing date, including 00000000, is unknown, not zero days.',
      asOf: 'Coverage returns loaded_at per company; the snapshot version pins Groups and exports.',
    },
  },
  'payables-ageing': {
    definition: 'Synthetic open supplier invoice items aged by posting date into whole-day buckets, with amounts already net of cash and credits through the supplied as-of date; not certified to SAP.',
    calculation: {
      valuation: 'Published aggregate buckets by company, basis, currency and age bucket with exact total_text and line_count; amounts preserve their input sign and exact currency precision, and currencies and amount bases are never combined. Synthetic aggregate publication only, with no reference numeric parity claim.',
      exclusions: 'Cleared items do not contribute; absent ageing groups stay absent rather than zero; explicitly controlled empty company/basis/currency slices remain coverage only. Publication stores aggregate buckets and count coverage, not invoice-item keys. Full as-of reconstruction from payment, credit and clearing events is not implemented; due-date ageing is not implemented; AR scope is unclear.',
      dateRule: 'Whole days from invoice posting date to the supplied as-of date in inclusive buckets 0-30, 31-60, 61-90 and 91+. age_basis is a required runtime setting with no default; only posting_date is supported today, and Finance decision 0.9 must set the invoice-age basis before use.',
      asOf: 'as_of and age_basis are returned exactly as published on each coverage and group row; the service never defaults or infers them. When no age basis is published the page shows Finance basis decision pending.',
    },
  },
  committed: {
    definition: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
    calculation: {
      valuation: 'Signed PO and scheduling agreement line values in document and company local currency, with returns negated; exact decimal amounts are not converted or totalled across currencies.',
      exclusions: 'Only the configured Committed categories and states are included; contracts, RFQs and held lines stay out. A deleted line contributes only the consumed value recorded before deletion, or zero when none.',
      dateRule: 'PO document date, including both boundary dates; the range does not filter posting date.',
      asOf: 'Published data version; the summary returns covered_from and covered_to for the covered PO document dates.',
    },
  },
  'commitment-ageing': {
    definition: 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
    calculation: {
      valuation: 'Open commitment per PO line from the open commitment rule, grouped by document or local basis, company, currency, category and age bucket; returns are negative and currencies are never combined or converted.',
      exclusions: 'Closed or deleted lines are zero; open lines older than 730 days or dated in the future are counted outside the look-back window and reported separately; the 5,000-row cap applies only to the optional line list.',
      dateRule: 'Whole UTC calendar days from the PO document date to the configured workspace business date, in inclusive buckets 0-30, 31-60, 61-90 and 91+.',
      asOf: 'Workspace business_date snapshot, with time_zone and max_lookback_days in Coverage; the host clock is never used.',
    },
  },
  'open-commitment': {
    definition: 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
    calculation: {
      valuation: 'Remaining obligation per PO line and currency basis: received less invoiced when delivery is complete, otherwise net value less invoiced; each line is floored at zero then returns are negated; document and local currencies stay separate with no conversion.',
      exclusions: 'Deleted lines, lines with a final invoice and lines with no invoice expected contribute zero; an over-invoiced line is floored at zero and cannot reduce another line.',
      dateRule: 'No date dimension: the service summary takes no date range and returns covered_from and covered_to as always null.',
      asOf: 'Published data version only; open commitment has no date dimension and no covered date range.',
    },
  },
  received: {
    definition: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
    calculation: {
      valuation: 'Each goods receipt event is valued at the current PO price (quantity times PO net price divided by price unit), not the SAP-posted receipt value; document and local currencies are kept separate with no fallback field or fallback rate. Credits subtract and debits add.',
      exclusions: 'A receipt that cannot be valued (blank PO currency, no usable PO rate, or receipt history currency not the company currency) is listed, never counted and never silently dropped; a line outside the PO ledger eligibility or listed as unknown category is out.',
      dateRule: 'Posting date; the optional scope range filters posting_date inclusively, and exports use the same scope dates.',
      asOf: 'Published data version (Events.version).',
    },
  },
  'po-counts': {
    definition: 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
    calculation: {
      valuation: 'Counts only: distinct PO documents (po_headers) and eligible PO ledger lines (po_lines) by company, plus distinct ORDERED PO documents by company, supplier and currency; no amounts or currency basis.',
      exclusions: 'Only the configured Committed categories and states count; contracts, RFQs and held lines stay out. Deleted lines remain eligible in company counts, while deleted PO items are excluded from vendor ORDERED counts.',
      dateRule: 'PO document date, inclusive bounds in the measure; the dashboard date range is ignored and the service publication coverage dates are shown per row.',
      asOf: 'Service publication coverage date_from to date_to per row.',
    },
  },
  'po-overview': {
    definition: 'Purchase-order counts, open commitment, commitment ageing and lifecycle statuses, each shown from its own service at its own version.',
    calculation: {
      valuation: 'Four independent published datasets on one screen: PO counts (counts only), open commitment, commitment ageing and lifecycle status groups; each card shows its own service\'s exact figures and no cross-service total is calculated.',
      exclusions: 'Each dataset keeps its own report\'s inclusion rules; lifecycle statuses are independent per PO line and per invoice and are never collapsed into one sequence.',
      dateRule: 'Each card follows its own date rule; the dashboard date range is not applied to any card.',
      asOf: 'Per card: PO counts service coverage dates, commitment-ageing business_date snapshot, and open commitment and lifecycle publication-defined versions.',
    },
  },
  people: {
    definition: 'PR and PO documents created in the selected period, grouped by technical, business and unclassified creator; business figures are a floor and amounts stay in document currency.',
    calculation: {
      valuation: 'PR and PO document counts and exact document-currency amounts grouped by company, document kind, creator class and currency; business is a floor, other class totals are exact, and amounts are not converted or rounded.',
      exclusions: 'Without any technical key only an unavailable state and the in-scope document count are returned, with no zero class figures; unmatched creators stay unclassified; duplicate documents and conflicting classes are refused.',
      dateRule: 'Creation date, ordered inclusive dates in the measure; the dashboard date range is ignored and the page shows the company publication period date_from to date_to.',
      asOf: 'Company publication period date_from to date_to in Coverage.',
    },
  },
  'down-payment-summary': {
    definition: 'Down payment chain measures by company and currency, with the certified running total shown separately from the period measures.',
    calculation: {
      valuation: 'Seven signed period measures per subcontract chain, company and document currency, VAT excluded; amounts are exact decimal strings from the source ledger and the Certified running total is reported separately, never added to the period measures.',
      exclusions: 'Only vendor subcontract chains count; status 2 postings are excluded; a chain failing Certified = Awaiting release + Released is flagged identity_break, excluded from aggregate measures, and shown with zero measure values and a diagnostic reason.',
      dateRule: 'Period measures use each posting\'s own posting date inside the selected period_from to period_through window; the Certified running total runs from running_from to running_through.',
      asOf: 'Coverage returns period_from to period_through and running_from to running_through per company; the snapshot version pins Coverage, Groups and exports.',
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
      dateRule: 'Service publication coverage date_from to date_to is shown per row; the dashboard date range is ignored.',
      asOf: 'Service publication coverage date_from to date_to per row.',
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
      asOf: 'Published data version; the summary returns covered_from and covered_to for the covered posting dates.',
    },
  },
  information: {
    definition: 'Measure definitions, worked examples and the currency policy: how each figure is counted and what the app does with currencies today.',
    calculation: {
      valuation: 'Reference content only: measure definitions, invented worked examples and the currency policy text; no report figure is calculated on this page, and the service says the cross-currency view is off until evidence.',
      exclusions: 'No rows are filtered or excluded here; measure status and metadata are shown as returned and missing fields are shown as Not available.',
      dateRule: 'No date or company scope applies; the page is a global reference and its metadata is not version-pinned.',
      asOf: 'The measure list returns live_version, live_since and loaded_at, the time of the live load; metadata is not version-pinned.',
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
      valuation: 'Access directory only: user ids, roles (viewer, analyst, technical, admin), enabled state and company grants; no business figures; accounts and passwords stay in the company sign-in.',
      exclusions: 'Sign-in accounts and passwords remain in Entra; admins can assign only companies they hold themselves and the admin role only to ids in the jod.admins deployment setting; nobody changes their own role or disables themselves and one enabled admin always remains.',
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
