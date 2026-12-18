// Reports library (`#/reports`, revamp plan 4.6; replaces the old flat Reports page and the
// retired Business areas page). Navigation only: this screen calls no service, summarises no
// figure and carries no company scope of its own — each report button hands the page id to the
// shell's onNavigate, and the reports themselves load under the chosen scope as before.
//
// Props: pages (the shell's registered page list), areas (AREAS from areas.js), upcoming (the
// upcoming.jsx entries) and onNavigate(pageId, options). Report buttons pass
// { focusReportHeading: true } so the shell moves keyboard focus to the opened
// report's heading; coming-later entries call it with the page id only. Published reports (kind 'report') are grouped
// by their registered area; counts are computed from that data, never hard-coded, and a page
// id already rendered under an earlier area is not rendered again, so no report is listed
// twice on this screen.
//
// Coming later: each area carries a collapsed list built from the upcoming entries whose
// parent group maps to it (procurement, payables, suppliers and projects keep their names;
// the finance group maps to the group-finance area). The operations and reports groups, plus
// any other non-admin parent with no area of its own, collect in the final collapsed "More
// coming later" section instead of vanishing. Admin entries (admin: true) are excluded here
// always: they belong to the Admin section, never to the library.
import { UpcomingLinks } from './upcoming.jsx';
import styles from './library-styles.js';

// One-line definitions keyed by report page id, paraphrased from the Definition/Tooltip text
// in docs/measures/*.md (and, for composite or renamed reports, the measure sheets behind
// them: po-counts, fiscal-periods, invoiced and down-payment-chains). Text only: no figure,
// amount or count from any sheet is copied here. Every registered report id must have an
// entry; an id with no entry renders its title only — never the area blurb as a silent
// substitute — so a missing definition stays a visible gap to report, not a hidden fallback.
export const REPORT_DEFINITIONS = {
  'po-overview': 'Purchase-order counts, open commitment, commitment ageing and lifecycle statuses, each shown from its own service at its own version.',
  'po-counts': 'Distinct purchase orders and their eligible lines by company, plus distinct ordered purchase orders by supplier and currency, kept separate.',
  received: 'Goods receipt events valued at the current purchase order price, with document and local currency amounts kept separate.',
  'open-commitment': 'The remaining obligation on each purchase order line after received and invoiced progress, with returns negative and currencies kept separate.',
  committed: 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, with returns reducing the total and currencies kept separate.',
  'commitment-ageing': 'Open commitment aged by whole days since the purchase order document date, grouped by bucket with document and local currencies kept separate.',
  people: 'PR and PO documents created in the selected period, grouped by technical, business and unclassified creator; business figures are a floor and amounts stay in document currency.',
  invoiced: 'Supplier invoices signed and net of tax, with credit memos and linked reversals netted, by posting date; PO and non-PO origins stay separate.',
  paid: 'Vendor cash payments from cleared payment documents, with reversals on their own dates; non-cash, unclassified and down-payment amounts stay separate.',
  'invoice-timing': 'The lag in days between an unambiguous goods receipt posting date and the invoice posting date; ambiguous invoices are unscored and counted separately.',
  'payables-ageing': 'Synthetic open supplier invoice items aged by posting date into whole-day buckets, with amounts already net of cash and credits through the supplied as-of date; not certified to SAP.',
  'down-payment-summary': 'Down payment chain measures by company and currency, with the certified running total shown separately from the period measures.',
  'dpc-chain-list': 'Every published down payment chain with its period measures, and the certified running total shown separately.',
  'supplier-classes': 'Invoiced spend split into exclusive supplier classes by basis, company and currency; credits and reversals stay signed and unknown suppliers remain unclassified.',
  'supplier-po-counts': 'Distinct ordered purchase orders counted separately for each company, supplier and currency.',
  'fiscal-trend': 'Invoiced amounts assigned to each company fiscal period by its own fiscal calendar, with currencies compared separately and missing prior periods left unknown.',
  'invoiced-by-company': 'Invoiced totals for each company from the invoiced summary, one bar set per currency with PO and No PO origins kept separate.',
};

// Upcoming parent group -> library area id. Groups absent from this map (operations and
// reports, and any future non-admin group) fall into "More coming later" below.
const AREA_FOR_PARENT = {
  procurement: 'procurement',
  payables: 'payables',
  suppliers: 'suppliers',
  projects: 'projects',
  finance: 'group-finance',
};

const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

function ComingLaterList({ entries, onNavigate }) {
  if (!entries.length) return null;
  return (
    <details className="library-coming-later">
      <summary>Coming later</summary>
      <UpcomingLinks entries={entries} onNavigate={onNavigate} />
    </details>
  );
}

export function ReportsLibrary({ pages = [], areas = [], upcoming = [], onNavigate }) {
  const orderedAreas = [...areas].sort(byOrder);
  const published = (Array.isArray(pages) ? pages : []).filter((page) => page?.kind === 'report');
  const publicUpcoming = (Array.isArray(upcoming) ? upcoming : []).filter((entry) => entry && !entry.admin);
  const moreComingLater = publicUpcoming.filter((entry) => !AREA_FOR_PARENT[entry.parent]);

  // Rendered report ids, shared across areas: a page registered under two areas (or listed
  // twice) still appears exactly once, under the first area in registry order.
  const rendered = new Set();

  return (
    <section className="page-panel panel library" aria-label="Reports library">
      <style>{styles}</style>
      <p className="eyebrow">Report library</p>
      <h1>Reports</h1>
      <p className="muted library-intro">Published reports grouped by area, followed by what is coming later in each area.</p>
      <div className="library-areas">
        {orderedAreas.map((area) => {
          const reports = published
            .filter((page) => page.area === area.id && !rendered.has(page.id))
            .sort(byOrder);
          reports.forEach((page) => rendered.add(page.id));
          const comingLater = publicUpcoming.filter((entry) => AREA_FOR_PARENT[entry.parent] === area.id);
          return (
            <article className="panel library-area-card" key={area.id} aria-labelledby={`library-area-${area.id}`}>
              <header className="library-area-heading">
                <span className="library-area-icon" aria-hidden="true">{area.icon ?? '▤'}</span>
                <div>
                  <h2 id={`library-area-${area.id}`}>{area.name}</h2>
                  <p className="muted library-area-blurb">{area.blurb}</p>
                </div>
                <span className="library-area-count">{reports.length} report{reports.length === 1 ? '' : 's'}</span>
              </header>
              {reports.length ? (
                <ul className="library-reports">
                  {reports.map((page) => {
                    const definition = REPORT_DEFINITIONS[page.id];
                    return (
                      <li key={page.id}>
                        {/* No aria-label: the accessible name is the visible title + definition, as axe label-content-name-mismatch requires (UI-20D fix). */}
                        <button type="button" className="report-card library-report"
                          onClick={() => onNavigate?.(page.id, { focusReportHeading: true })}>
                          <span className="library-report-copy">
                            <strong>{page.title}</strong>
                            {definition && <small>{definition}</small>}
                          </span>
                          <span aria-hidden="true">→</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted library-empty">No published reports in this area yet.</p>
              )}
              <ComingLaterList entries={comingLater} onNavigate={onNavigate} />
            </article>
          );
        })}
      </div>
      {moreComingLater.length > 0 && (
        <section className="library-more" aria-label="More coming later">
          <details className="library-coming-later">
            <summary>More coming later</summary>
            <UpcomingLinks entries={moreComingLater} onNavigate={onNavigate} />
          </details>
        </section>
      )}
    </section>
  );
}

export default ReportsLibrary;
