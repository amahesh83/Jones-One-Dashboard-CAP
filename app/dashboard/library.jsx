// Reports library (`#/reports`, revamp plan 4.6; replaces the old flat Reports page and the
// retired Business areas page). Navigation only: this screen calls no service, summarises no
// figure and carries no company scope of its own — each report button hands the page id to the
// shell's onNavigate, and the reports themselves load under the chosen scope as before.
//
// Props: pages (the shell's registered page list), areas (AREAS from areas.js), upcoming (the
// upcoming.jsx entries) and onNavigate(pageId, options). Report buttons pass
// { focusReportHeading: true } so the shell moves keyboard focus to the opened
// report's heading; coming-later entries call it with the page id only.
//
// Honest status grouping: registered pages of kind 'report' are split by the readiness of
// their registry entry. Only readiness 'ready' entries appear as available reports; 'held'
// and 'upcoming' entries are listed in their own labelled groups with the registry reason,
// never under Report available. A working screen is "Report available", not live data:
// data availability depends on the chosen scope and is shown by the report itself, so this
// static list never invents a data state. Counts are computed from the rendered available
// list, never hard-coded, and a page id already rendered under an earlier area is not
// rendered again, so no report is listed twice on this screen.
//
// Coming later: each area carries a collapsed list built from the upcoming entries whose
// parent group maps to it (procurement, payables, suppliers and projects keep their names;
// the finance group maps to the group-finance area). The operations and reports groups, plus
// any other non-admin parent with no area of its own, collect in the final collapsed "More
// coming later" section instead of vanishing. Admin entries (admin: true) are excluded here
// always: they belong to the Admin section, never to the library.
import { entryFor, partitionReports } from './registry.js';
import { UpcomingLinks } from './upcoming.jsx';
import styles from './library-styles.js';

// Styles for the separate status groups, appended to the shared library styles so the
// area-grid and card rules stay in library-styles.js.
const STATUS_STYLES = `
.library-status-heading { margin: 0 0 var(--s2); color: var(--muted); font-size: 10px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.library-area-card > .library-status-heading:first-of-type { margin-top: var(--s3); }
.library-area-card > .library-status-heading:first-of-type + .library-reports { margin-top: 0; }
.library-status-group { margin-top: var(--s3); padding-top: var(--s3); border-top: 1px solid var(--border); }
.library-status-list { display: grid; gap: var(--s2); margin: 0; padding: 0; list-style: none; }
.library-status-report { width: 100%; }
.library-status-copy { display: grid; min-width: 0; gap: 5px; }
.library-status-copy small { overflow-wrap: anywhere; }
.library-status-tag { display: inline-block; justify-self: start; padding: 2px 7px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.library-status-tag-held { border-color: color-mix(in srgb, var(--held) 32%, transparent); background: var(--held-bg); color: var(--held); }
`;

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

function StatusReportList({ id, heading, statusKey, pages, onNavigate }) {
  if (!pages.length) return null;
  return (
    <section className="library-status-group" aria-labelledby={id}>
      <h3 className="library-status-heading" id={id}>{heading}</h3>
      <ul className="library-status-list">
        {pages.map((page) => {
          const entry = entryFor(page.id);
          const definition = REPORT_DEFINITIONS[page.id];
          const tag = statusKey === 'held' ? 'Held' : 'Upcoming';
          return (
            <li key={page.id}>
              <button type="button" className={`report-card library-status-report library-status-report-${statusKey}`}
                onClick={() => onNavigate?.(page.id, { focusReportHeading: true })}>
                <span className="library-status-copy">
                  <strong>{page.title}</strong>
                  <span className={`library-status-tag${statusKey === 'held' ? ' library-status-tag-held' : ''}`}>{tag}</span>
                  {definition && <small>{definition}</small>}
                  {entry?.reason && <small>{entry.reason}</small>}
                </span>
                <span aria-hidden="true">→</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ReportsLibrary({ pages = [], areas = [], upcoming = [], onNavigate }) {
  const orderedAreas = [...areas].sort(byOrder);
  const reportPages = (Array.isArray(pages) ? pages : []).filter((page) => page?.kind === 'report');
  const { available, held, upcoming: upcomingRegistered } = partitionReports(reportPages);
  const publicUpcoming = (Array.isArray(upcoming) ? upcoming : []).filter((entry) => entry && !entry.admin);
  const moreComingLater = publicUpcoming.filter((entry) => !AREA_FOR_PARENT[entry.parent]);

  // Rendered report ids, shared across areas and status groups: a page registered under two
  // areas (or listed twice) still appears exactly once, under the first area in registry order.
  const rendered = new Set();
  const takeForArea = (list, areaId) => list
    .filter((page) => page.area === areaId && !rendered.has(page.id))
    .sort(byOrder)
    .map((page) => {
      rendered.add(page.id);
      return page;
    });

  return (
    <section className="page-panel panel library" aria-label="Reports library">
      <style>{`${styles}${STATUS_STYLES}`}</style>
      <p className="eyebrow">Report library</p>
      <h1>Reports</h1>
      <p className="muted library-intro">Reports available in each area. Whether data is available for your selection is shown in the report. Held and upcoming routes are listed separately and are never counted as available.</p>
      <div className="library-areas">
        {orderedAreas.map((area) => {
          const reports = takeForArea(available, area.id);
          const heldReports = takeForArea(held, area.id);
          const upcomingReports = takeForArea(upcomingRegistered, area.id);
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
              <h3 className="library-status-heading" id={`library-available-${area.id}`}>Report available</h3>
              {reports.length ? (
                <ul className="library-reports" aria-labelledby={`library-available-${area.id}`}>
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
                <p className="muted library-empty">No reports available in this area yet.</p>
              )}
              <StatusReportList id={`library-held-${area.id}`} heading="Held" statusKey="held"
                pages={heldReports} onNavigate={onNavigate} />
              <StatusReportList id={`library-upcoming-${area.id}`} heading="Upcoming" statusKey="upcoming"
                pages={upcomingReports} onNavigate={onNavigate} />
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
