// The business areas that group the dashboard's reports. Pure data (no React) so Node tests can import it.
// The old `today` and `areas` pages are retired (UI-15 and UI-6): neither is registered, and
// Home and the Reports library replace them.
//
// `sources` (UI-14) describes, per area, WHAT the area overview fetches and shows. The original
// shape is a `headline` descriptor, up to five `kpis` and up to three `charts`. Payables, Projects,
// Suppliers and Group finance use the `sections` shape instead: ordered sections, each with a
// title, a plain-English description (from the Reports library definitions where one exists), and
// its own `figures` / `charts` / `supporting` detail / `unavailable` notices / `upcoming` entries.
// Each descriptor names a `call` key — a service-read key the area page maps to a fetcher (see
// area-page.jsx FETCHERS) — a `reportId` the figure links into, and the field/basis/bucket to
// display when the call kind needs one. A descriptor with `definitionId` also shows a
// "How this is calculated" disclosure using that library definition; an optional `source` labels
// the service it was read from. `entity` rows show basis/origin when the service returned them.
// Display kinds: `summary` (a summary() totals row), `entity` (an entity row field),
// `supplierSpend` (a supplierSpend group total) and `supplierBucket` (one bucket of a group).
// Chart kinds: `summaryCurrency`, `entityCurrency`, `supplierClasses`, `supplierCompany` and
// `fiscalPeriods`; every chart shows one currency only. No figure is ever summed in the browser:
// descriptors only select rows and fields the service already returned.
//
// Procurement's committed summary (B2) and open-commitment summary (B3) are published service
// functions (CommittedService.summary and OpenCommitmentService.summary), called through the
// committed-summary / open-commitment-summary fetchers; the page shows `—` with a reason only
// for a not-ready or failed summary.
//
// Intentional approximations to the section 4.3 matrix wording, using only published reads/fields
// (confirmed on review): Projects has no "DPC groups by status" read, so its charts show Groups
// period/amount measures by company; Group finance's fiscal chart uses the fiscal-periods Periods
// entity read rather than a fiscal-periods/compare function; and entity reads are capped at the
// first 200 returned rows (notes on those fetchers say so), so Suppliers' PO-count chart is a
// sample of the first returned rows, never ranked by count. Titles and notes on the page state
// these limits rather than implying them away.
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
      sections: [
        {
          id: 'supplier-invoices-payments',
          title: 'Supplier invoices & payments',
          definitionIds: ['invoiced', 'paid'],
          figures: [
            { label: 'Invoiced', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summary', definitionId: 'invoiced' },
            { label: 'Paid', reportId: 'paid', call: 'paid-summary', kind: 'summary', definitionId: 'paid' },
          ],
          charts: [
            { title: 'Invoice trend by fiscal period', reportId: 'fiscal-trend', reportTitle: 'Fiscal Trend', call: 'fiscal-periods', kind: 'fiscalPeriods', featured: true, definitionId: 'fiscal-trend' },
            { title: 'Invoice origin (PO / No PO)', reportId: 'invoiced', call: 'invoiced-summary', kind: 'summaryCurrency', definitionId: 'invoiced' },
            { title: 'Paid by currency', reportId: 'paid', call: 'paid-summary', kind: 'summaryCurrency', definitionId: 'paid' },
          ],
          supporting: [
            {
              label: 'Invoice ageing by bucket',
              reportId: 'payables-ageing',
              call: 'ageing-buckets',
              kind: 'ageingBuckets',
              definitionId: 'payables-ageing',
              source: 'Service: payables-ageing/Groups',
            },
          ],
        },
        {
          id: 'open-invoice-ageing',
          title: 'Open invoice ageing',
          description: 'How old open supplier invoices are, using invoice age from posting date. Amounts stay separate by company, basis, currency and age bucket; no combined total is shown.',
          definitionIds: ['payables-ageing'],
          links: [
            { label: 'View invoice ageing', reportId: 'payables-ageing', ariaLabel: 'View invoice ageing — the Payables Ageing report' },
          ],
        },
        {
          id: 'supplier-account-detail',
          title: 'Supplier account detail',
          description: 'An investigation view of one supplier and its open and cleared invoice items, like the SAP FBL1N list.',
          upcoming: [
            {
              id: 'upcoming-supplier-accounts',
              title: 'Supplier account items (FBL1N)',
              dependency: 'An FBL1N-style supplier item read service and screen are not published yet.',
              owner: 'owner assignment pending',
            },
          ],
        },
        {
          id: 'process-performance',
          title: 'Process performance',
          secondary: true,
          definitionIds: ['invoice-timing'],
          supporting: [
            {
              label: 'Invoice timing coverage',
              reportId: 'invoice-timing',
              call: 'timing-coverage',
              definitionId: 'invoice-timing',
              asOfLabel: 'As of',
              metrics: [
                { label: 'Source invoices', field: 'source_invoice_count' },
                { label: 'Date-pair rows', field: 'pair_rows' },
                { label: 'Ambiguous (unscored)', field: 'ambiguous_invoices' },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    // Projects' front door is one "Subcontract payments" section from the real DPC Groups read:
    // certified (period and a separately labelled running total), still to pay and retention held.
    // Chain requests are kept apart from posted money (Paid) and no FI totals are guessed. The
    // Chain List opens from the explicit "View chains" link, not a second front-door card.
    id: 'projects', name: 'Projects & subcontracts', icon: '▦', blurb: 'Subcontract down payment chain payments and the chains behind them.', order: 3,
    sources: {
      sections: [
        {
          id: 'subcontract-payments',
          title: 'Subcontract payments',
          description: 'Amounts certified, still to pay and retention held for subcontract down payment chains, by company and document currency. Certified and still-to-pay figures are chain requests; Paid is posted money, shown separately. No FI totals are shown.',
          definitionIds: ['down-payment-summary'],
          links: [
            { label: 'View chains', reportId: 'dpc-chain-list', ariaLabel: 'View chains — the Down Payment Chain List report' },
          ],
          figures: [
            { label: 'Certified this period', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'certified_period', definitionId: 'down-payment-summary' },
            { label: 'Certified running total (separate from period measures)', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'certified_running_total', definitionId: 'down-payment-summary', how: 'The certified running total runs from the fiscal-window start through the selected period end and is never added to Certified this period or any other period measure.' },
            { label: 'Still to pay', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'still_to_pay', definitionId: 'down-payment-summary' },
            { label: 'Retention held', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entity', field: 'retention_held', definitionId: 'down-payment-summary' },
          ],
          charts: [
            { title: 'Certified this period by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'certified_period', featured: true, definitionId: 'down-payment-summary' },
            { title: 'Still to pay by company', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'still_to_pay', definitionId: 'down-payment-summary' },
            { title: 'Paid by company (posted money)', reportId: 'down-payment-summary', call: 'dpc-groups', kind: 'entityCurrency', field: 'paid', definitionId: 'down-payment-summary' },
          ],
          upcoming: [
            {
              id: 'upcoming-project-cost',
              title: 'Project and WBS costs',
              dependency: 'Project and work breakdown cost measures are not available yet.',
              owner: 'owner assignment pending',
            },
            {
              id: 'upcoming-wbs-margin',
              title: 'WBS margin',
              dependency: 'The margin definition and supporting measures are still pending.',
              owner: 'owner assignment pending',
            },
            {
              id: 'upcoming-cost-centres',
              title: 'Cost centre analysis',
              dependency: 'The account-assignment and actual-line measures are not available yet.',
              owner: 'owner assignment pending',
            },
          ],
        },
      ],
    },
  },
  {
    // Suppliers' front door is one "Supplier activity" section: spend by supplier class and PO
    // counts are kept as separate breakdowns (a PO count is not spend and is never added to it).
    // Supplier figures link to Spend by supplier class (UI-12); the PO-count sample links to
    // Suppliers by PO count (UI-12). Vendor 360 is upcoming until a combined vendor service/page
    // supplies spend, commitments and activity, and never shows a faked profile.
    id: 'suppliers', name: 'Suppliers', icon: '▧', blurb: 'Spend and purchase order activity grouped by supplier.', order: 4,
    sources: {
      sections: [
        {
          id: 'supplier-activity',
          title: 'Supplier activity',
          description: 'Spend by supplier class and purchase order counts are separate supplier breakdowns; a purchase order count is not spend, and the two are never added together.',
          definitionIds: ['supplier-classes', 'supplier-po-counts'],
          figures: [
            { label: 'Invoiced by supplier class', reportId: 'supplier-classes', call: 'supplier-spend', kind: 'supplierSpend', definitionId: 'supplier-classes' },
          ],
          charts: [
            { title: 'Spend by supplier class', reportId: 'supplier-classes', call: 'supplier-spend', kind: 'supplierClasses', featured: true, definitionId: 'supplier-classes' },
            { title: 'PO count by supplier (first returned rows)', reportId: 'supplier-po-counts', reportTitle: 'Suppliers by PO count', call: 'po-counts-vendors', kind: 'entityCurrency', field: 'po_count', valueKind: 'count', definitionId: 'supplier-po-counts' },
          ],
          upcoming: [
            {
              id: 'upcoming-vendors-360',
              title: 'Vendor 360',
              dependency: 'A combined vendor service/page covering spend, commitments and activity is not published yet; PO counts alone do not make a vendor profile.',
              owner: 'owner assignment pending',
            },
          ],
        },
      ],
    },
  },
  {
    // Group finance's front door is one "Company comparison" section: Invoiced by company
    // (invoiced/summary) and Fiscal Trend (fiscal-periods/Periods) sit together, each labelled
    // with its own service, version and amount basis, and their figures are never added together.
    // Consolidated Group EUR stays visibly unavailable until the server supplies an approved
    // conversion contract (decision 10), never a local amount under an EUR label. Allocation stays
    // Upcoming with its exact missing dependency: no read service and no report page yet.
    id: 'group-finance', name: 'Group finance', icon: '▨', blurb: 'Company-level invoicing and fiscal period trends across the group.', order: 5,
    sources: {
      sections: [
        {
          id: 'company-comparison',
          title: 'Company comparison',
          description: 'Invoiced totals by company and the fiscal period trend are read from separate services, each with its own data version and amount basis. They are shown side by side and never added together.',
          definitionIds: ['invoiced-by-company', 'fiscal-trend'],
          figures: [
            {
              label: 'Invoiced by company',
              reportId: 'invoiced-by-company',
              call: 'invoiced-summary',
              kind: 'summary',
              definitionId: 'invoiced-by-company',
              source: 'Service: invoiced/summary',
            },
            {
              label: 'Fiscal Trend',
              reportId: 'fiscal-trend',
              call: 'fiscal-periods',
              kind: 'entity',
              field: 'total',
              definitionId: 'fiscal-trend',
              source: 'Service: fiscal-periods/Periods',
              how: 'Fiscal Trend reads its own service version and amount basis; its fiscal-period totals are never added to Invoiced by company figures.',
            },
          ],
          unavailable: [
            {
              id: 'consolidated-group-eur',
              title: 'Consolidated Group EUR',
              reason: 'Unavailable: there is no approved server-side conversion contract to combine company amounts into one EUR figure (decision 10: document and local currency only until reporting-rate evidence exists). No local-currency amount is shown under an EUR label.',
            },
          ],
          charts: [
            {
              title: 'Invoiced by company · Document',
              reportId: 'invoiced-by-company',
              call: 'invoiced-summary',
              kind: 'summaryCurrency',
              basis: 'DOCUMENT',
              featured: true,
              definitionId: 'invoiced-by-company',
              source: 'Service: invoiced/summary',
            },
            {
              title: 'Fiscal Trend by fiscal period',
              reportId: 'fiscal-trend',
              call: 'fiscal-periods',
              kind: 'fiscalPeriods',
              definitionId: 'fiscal-trend',
              source: 'Service: fiscal-periods/Periods',
            },
            {
              title: 'Invoiced by company · Local',
              reportId: 'invoiced-by-company',
              call: 'invoiced-summary',
              kind: 'summaryCurrency',
              basis: 'LOCAL',
              definitionId: 'invoiced-by-company',
              source: 'Service: invoiced/summary',
            },
          ],
          upcoming: [
            {
              // No upcoming destination entry exists in upcoming.jsx for Allocation, so this card
              // carries no navigation link (no broken destination) until a service/page is built.
              title: 'Allocation',
              dependency: 'An AllocationService read service and an Allocation report page are not published yet; the allocation measure is synthetic only and its SAP EKKN mapping is not certified.',
              owner: 'owner assignment pending',
            },
          ],
        },
      ],
    },
  },
];

export const areaById = new Map(AREAS.map((area) => [area.id, area]));

export const areaName = (id) => areaById.get(id)?.name ?? null;
