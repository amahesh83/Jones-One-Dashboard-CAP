// The business areas that group the dashboard's reports. Pure data (no React) so Node tests can import it.
// `today` and `areas` are classified as reference (area null) until UI-15 and UI-6 retire them.
//
// `sources` (UI-14) describes, per area, WHAT the area overview fetches and shows: the headline
// descriptor, up to five KPI descriptors and up to three chart descriptors. Each descriptor names a
// `call` key — a service-read key the area page maps to a fetcher (see area-page.jsx FETCHERS) —
// a `reportId` the figure links into, and the field/basis/bucket to display when the call kind
// needs one. Display kinds: `summary` (a summary() totals row), `entity` (an entity row field),
// `supplierSpend` (a supplierSpend group total) and `supplierBucket` (one bucket of a group).
// Chart kinds: `summaryCurrency`, `entityCurrency`, `supplierClasses`, `supplierCompany` and
// `fiscalPeriods`; every chart shows one currency only. No figure is ever summed in the browser:
// descriptors only select rows and fields the service already returned.
//
// Procurement's committed summary (B2) and open-commitment summary (B3) are called as specified in
// the revamp plan; until those services publish the function the page shows `—` with a reason.
//
// Intentional approximations to the section 4.3 matrix wording, using only published reads/fields
// (confirmed on review): Projects has no "DPC groups by status" read, so its charts show Groups
// period/amount measures by company; Group finance's fiscal chart uses the fiscal-periods Periods
// entity read rather than a fiscal-periods/compare function; and entity reads are capped at the
// first 200 returned rows (notes on those fetchers say so), so Suppliers' PO-count chart is not
// ranked by count. Titles and notes on the page state these limits rather than implying them away.
export const AREAS = [
  {
    id: 'procurement', name: 'Procurement', icon: '▣', blurb: 'Purchase orders, receipts and commitments across the selected companies.', order: 1,
    sources: {
      headline: { label: 'Committed', reportId: 'committed', call: 'committed-summary', kind: 'summary' },
      kpis: [
        { label: 'Committed', reportId: 'committed', call: 'committed-summary', kind: 'summary' },
        { label: 'Open commitment', reportId: 'open-commitment', call: 'open-commitment-summary', kind: 'summary' },
        { label: 'PO headers', reportId: 'po-counts', call: 'po-counts-companies', kind: 'entity', field: 'po_headers' },
        { label: 'PO lines', reportId: 'po-counts', call: 'po-counts-companies', kind: 'entity', field: 'po_lines' },
      ],
      charts: [
        { title: 'Committed by currency', reportId: 'committed', call: 'committed-summary', kind: 'summaryCurrency', featured: true },
        { title: 'Open commitment by currency', reportId: 'open-commitment', call: 'open-commitment-summary', kind: 'summaryCurrency' },
        { title: 'PO headers by company', reportId: 'po-counts', call: 'po-counts-companies', kind: 'entityCurrency', field: 'po_headers', valueKind: 'count' },
      ],
    },
  },
  {
    id: 'payables', name: 'Payables', icon: '▥', blurb: 'Supplier invoices, payments and invoice timing across the selected companies.', order: 2,
    sources: {
      headline: { label: 'Invoiced', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary' },
      kpis: [
        { label: 'Invoiced', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary' },
        { label: 'Paid', reportId: 'paid', call: 'paid-summary', kind: 'summary' },
        { label: 'Invoice timing — source invoices', reportId: 'invoice-timing', call: 'timing-coverage', kind: 'entity', field: 'source_invoice_count' },
        { label: 'Invoice timing — ambiguous (unscored)', reportId: 'invoice-timing', call: 'timing-coverage', kind: 'entity', field: 'ambiguous_invoices' },
      ],
      charts: [
        { title: 'Invoice trend by fiscal period', reportId: 'fiscal-trend', call: 'fiscal-periods', kind: 'fiscalPeriods', featured: true },
        { title: 'Invoiced by origin (PO / No PO)', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summaryCurrency' },
        { title: 'Paid by currency', reportId: 'paid', call: 'paid-summary', kind: 'summaryCurrency' },
      ],
    },
  },
  {
    id: 'projects', name: 'Projects & subcontracts', icon: '▦', blurb: 'Down payment chain summaries and their individual chain records.', order: 3,
    sources: {
      headline: { label: 'Certified this period', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'certified_period' },
      kpis: [
        { label: 'Certified running total', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'certified_running_total' },
        { label: 'Awaiting release', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'awaiting_release' },
        { label: 'Payable', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'payable' },
        { label: 'Retention held', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'retention_held' },
        { label: 'Still to pay', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'still_to_pay' },
      ],
      charts: [
        { title: 'Certified this period by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'certified_period', featured: true },
        { title: 'Still to pay by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'still_to_pay' },
        { title: 'Paid by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'paid' },
      ],
    },
  },
  {
    // Supplier figures link to the existing Invoiced report, where supplierSpend lives today;
    // retarget these reportIds when UI-12 registers the supplier-class reports.
    id: 'suppliers', name: 'Suppliers', icon: '▧', blurb: 'Spend and purchase order activity grouped by supplier.', order: 4,
    sources: {
      headline: { label: 'Invoiced by supplier class', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierSpend' },
      kpis: [
        { label: 'Creditor', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierBucket', bucket: 'CREDITOR' },
        { label: 'Subcontractor', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierBucket', bucket: 'SUBCONTRACTOR' },
        { label: 'Internal employee', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierBucket', bucket: 'INTERNAL_EMPLOYEE' },
        { label: 'Intercompany', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierBucket', bucket: 'INTERCOMPANY' },
        { label: 'Unclassified', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierBucket', bucket: 'UNCLASSIFIED' },
      ],
      charts: [
        { title: 'Spend by supplier class', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierClasses', featured: true },
        { title: 'Invoiced by company', reportId: 'invoiced', call: 'supplier-spend', kind: 'supplierCompany' },
        { title: 'PO count by supplier (first returned rows)', reportId: 'po-counts', call: 'po-counts-vendors', kind: 'entityCurrency', field: 'po_count', valueKind: 'count' },
      ],
    },
  },
  {
    // Invoiced-by-company figures link to the existing Invoiced report until UI-13 registers
    // its own report; the fiscal-trend chart links to the Fiscal Trend report.
    id: 'group-finance', name: 'Group finance', icon: '▨', blurb: 'Company-level invoicing and fiscal period trends across the group.', order: 5,
    sources: {
      headline: { label: 'Invoiced by company', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary' },
      kpis: [
        { label: 'Invoiced · Document', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary', basis: 'DOCUMENT', field: 'total' },
        { label: 'Invoiced · Local', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary', basis: 'LOCAL', field: 'total' },
        { label: 'Invoice lines · Document', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary', basis: 'DOCUMENT', field: 'lines' },
      ],
      charts: [
        { title: 'Invoiced by company', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summaryCurrency', basis: 'DOCUMENT', featured: true },
        { title: 'Fiscal periods', reportId: 'fiscal-trend', call: 'fiscal-periods', kind: 'fiscalPeriods' },
        { title: 'Invoiced by company · Local', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summaryCurrency', basis: 'LOCAL' },
      ],
    },
  },
];

export const areaById = new Map(AREAS.map((area) => [area.id, area]));

export const areaName = (id) => areaById.get(id)?.name ?? null;
