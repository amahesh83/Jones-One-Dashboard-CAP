// The business areas that group the dashboard's reports. Pure data (no React) so Node tests can
// import it.
//
// Each area carries the approved Jones One display title (the registered id stays the route key;
// `name` and `title` carry the same display label so rail, breadcrumb, library, picker and
// dashboard never show different names for the same area), its short decision question,
// the real date basis of the sources on its dashboard, the authorised report order, the
// service reads the dedicated area dashboard makes, and the contract-level unavailable notes.
//
// Money and scope rules for the area dashboards:
// - Every figure shown is a string or count returned by a service; nothing is summed, netted,
//   converted or averaged in the browser. The only arithmetic is bar/segment width scaling from
//   exact decimal magnitudes with BigInt (presentation only).
// - Currency bases (DOCUMENT/LOCAL), currencies, companies, origins and periods stay separate.
//   Group EUR stays unavailable (decision 10); no conversion is performed or implied.
// - Every read keeps its own preview coverage, version, readiness and error state. A panel whose
//   service is unavailable shows an honest dash with the reason; report links stay available.
// - Amounts use the target's exact money strings; a missing value is `—`, never zero.

// The decision question for every registered report, used beside its area link. Text only.
export const REPORT_QUESTIONS = {
  'po-overview': 'Where are orders getting stuck?',
  'po-counts': 'How many orders and lines were placed?',
  committed: 'What did we commit to buying?',
  'open-commitment': 'What value is still outstanding?',
  'commitment-ageing': 'Which commitments have been open the longest?',
  received: 'What was received and when?',
  people: 'Who is creating the orders?',
  invoiced: 'Which invoices came through without a PO?',
  'payables-ageing': 'How long have unpaid invoices been open?',
  'invoice-timing': 'Where are invoices taking longer to process?',
  paid: 'Which payments were released?',
  'down-payment-summary': 'How much certified work is still unpaid?',
  'dpc-chain-list': 'Which contracts explain the balance?',
  'supplier-classes': 'Which supplier groups account for spend?',
  'supplier-po-counts': 'Which suppliers receive the most orders?',
  'invoiced-by-company': 'How much was invoiced in each company?',
  'fiscal-trend': 'How did spend change through the year?',
};

export const AREAS = [
  {
    id: 'procurement',
    name: 'Procurement',
    title: 'Procurement',
    icon: '▣',
    svgIcon: 'orders',
    blurb: 'Purchase orders, receipts and commitments across the selected companies.',
    question: 'Where are orders getting stuck, and what value is still committed?',
    dateBasis: 'PO counts use service publication coverage dates; Committed applies the dashboard date range to PO document dates; Open commitment has no date dimension; commitment ageing is an as-of business-date snapshot measured from PO document date (not a delivery date).',
    order: 1,
    reportIds: ['po-overview', 'po-counts', 'committed', 'open-commitment', 'commitment-ageing', 'received', 'people'],
    reads: [
      { call: 'committed-summary', label: 'Committed summary (committed/summary)' },
      { call: 'open-commitment-summary', label: 'Open commitment summary (open-commitment/summary)' },
      { call: 'po-counts-companies', label: 'PO counts by company (po-counts/Companies)' },
      { call: 'commitment-ageing', label: 'Commitment ageing (commitment-ageing/Coverage and Groups)', asOfLabel: 'Business date' },
    ],
    unavailable: [
      {
        title: 'Monthly PO activity',
        reason: 'No monthly purchase-order series is published. PO counts returns a service coverage window per company and Committed returns totals for a date range, so no monthly line or bar is drawn.',
      },
      {
        title: 'PO status mix',
        reason: 'Mutually exclusive Closed, Open on track and Overdue purchase-order statuses are not published or reconciled. Published lifecycle statuses are independent delivery, invoice and payment dimensions, shown separately in PO Overview.',
      },
      {
        title: 'Open and overdue order counts',
        reason: 'No published open-order or overdue-order count is available. Commitment ageing is measured from the PO document date and does not establish a missed delivery date.',
      },
      {
        title: '91–180 and 181+ day paths',
        reason: 'Published commitment-ageing buckets are 0-30, 31-60, 61-90 and 91+. A further split into 91–180 and 181+ days is not published; the published line list shows each line’s age in days.',
      },
    ],
  },
  {
    id: 'payables',
    name: 'Finance & Payables',
    title: 'Finance & Payables',
    icon: '▥',
    svgIcon: 'invoice',
    blurb: 'Supplier invoices, payments and invoice timing across the selected companies.',
    question: 'Which invoices came through without a PO, and what is still unpaid?',
    dateBasis: 'Invoiced applies the dashboard date range to invoice posting date; Paid uses the event month; Fiscal Trend uses company fiscal periods; invoice ageing and invoice timing are as-of snapshots with their own returned dates.',
    order: 2,
    reportIds: ['invoiced', 'payables-ageing', 'invoice-timing', 'paid'],
    reads: [
      { call: 'invoiced-summary', label: 'Invoiced summary (invoiced/summary)' },
      { call: 'paid-summary', label: 'Paid summary (paid/summary)' },
      { call: 'fiscal-periods', label: 'Fiscal periods (fiscal-periods/Periods)' },
      { call: 'ageing-buckets', label: 'Payables ageing (payables-ageing/Coverage and Groups)', asOfLabel: 'As of' },
      { call: 'timing-coverage', label: 'Invoice timing coverage (invoice-timing/Coverage)', asOfLabel: 'As of' },
      { call: 'incomplete-origin', label: 'Incomplete invoice origin (incomplete-origin/Coverage and Groups)' },
    ],
    unavailable: [
      {
        title: 'Unresolved origin report',
        reason: 'Incomplete invoice origins are published to the Action centre. There is no separate report route for unresolved origins, so the origin check links to the Action centre and no unresolved share is derived here.',
      },
    ],
  },
  {
    id: 'projects',
    name: 'Projects & Margins',
    title: 'Projects & Margins',
    icon: '▦',
    svgIcon: 'layers',
    blurb: 'Subcontract down payment chain payments and the chains behind them.',
    question: 'Which projects are losing margin, and how much certified work is still unpaid?',
    dateBasis: 'Down Payment Chains has no dashboard date filter; its published Coverage period and running-total windows apply, and Paid is posted money kept separate from chain requests.',
    order: 3,
    reportIds: ['down-payment-summary', 'dpc-chain-list'],
    reads: [
      { call: 'dpc-groups', label: 'Down payment chains (down-payment-chains/Coverage and Groups)' },
    ],
    unavailable: [
          {
        title: 'Project margin forecast',
        reason: 'Project mapping, versioned budgets, WBS, approved revenue and forecasts are not evidenced or published yet. No project budget margin, forecast margin, movement in percentage points or cost bridge is drawn. The scenario needs revenue greater than zero, margin = (revenue − forecast cost) ÷ revenue, forecast cost = actuals + outstanding commitments excluded from actuals + other cost to complete excluding both, and movement = forecast margin minus budget margin in percentage points (not percent change); paid, invoiced or certified value is never substituted for project revenue. Original budget, revisions and approved variations must stay distinct. A separate synthetic scenario is required for design acceptance.',
      },
      {
        title: 'Projects to review',
        reason: 'A margin review list needs the validated project budget and forecast margin measures. Until those are published, no project rows, risk counts or changes are invented here.',
      },
    ],
  },
  {
    id: 'suppliers',
    name: 'Suppliers',
    title: 'Suppliers',
    icon: '▧',
    svgIcon: 'bank',
    blurb: 'Spend and purchase order activity grouped by supplier.',
    question: 'Which suppliers receive the most orders, and where does spend go?',
    dateBasis: 'Spend by supplier class applies the dashboard date range to invoice posting date; Suppliers by PO count uses service publication coverage dates and is never filtered by the dashboard dates.',
    order: 4,
    reportIds: ['supplier-classes', 'supplier-po-counts'],
    reads: [
      { call: 'supplier-spend', label: 'Supplier spend (invoiced/summary and invoiced/supplierSpend)' },
      { call: 'po-counts-vendors', label: 'Suppliers by PO count (po-counts/Vendors)' },
    ],
    unavailable: [
      {
        title: 'Top three suppliers and concentration',
        reason: 'Ranked supplier-spend and supplier-concentration measures are not published. The returned PO count rows are a capped sample of the top rows ranked by PO count descending (capped at 200); display sorting changes chart order only, and order frequency is not spend.',
      },
      {
        title: 'Supplier profile',
        reason: 'A supplier profile needs an authorised stable supplier identity, certified cross-company mapping and a combined vendor service. None are published, so the returned order-count bars open the supported Suppliers by PO count report instead of a fabricated profile.',
      },
    ],
  },
  {
    id: 'group-finance',
    name: 'Group finance',
    title: 'Group finance',
    icon: '▨',
    svgIcon: 'chart',
    blurb: 'Company-level invoicing and fiscal period trends across the group.',
    question: 'How much was invoiced in each company, and how did spend change through the year?',
    dateBasis: 'Invoiced by company applies the dashboard date range to invoice posting date; Fiscal Trend uses company fiscal periods and service publication (periods 1–12 follow the company calendar, special periods 13–16 have no dates).',
    order: 5,
    reportIds: ['invoiced-by-company', 'fiscal-trend'],
    reads: [
      { call: 'invoiced-summary', label: 'Invoiced summary (invoiced/summary)' },
      { call: 'fiscal-periods', label: 'Fiscal periods (fiscal-periods/Periods)' },
    ],
    unavailable: [
      {
        id: 'consolidated-group-eur',
        title: 'Consolidated Group EUR',
        status: 'unavailable',
        reason: 'Unavailable: there is no approved server-side conversion contract to combine company amounts into one EUR figure (decision 10: document and local currency only until reporting-rate evidence exists). No local-currency amount is shown under an EUR label.',
      },
      {
        id: 'monthly-invoiced-average',
        title: 'Invoiced by month and monthly average',
        status: 'unavailable',
        reason: 'Unavailable: calendar-month invoiced totals and a contract-approved monthly average are not published. Fiscal Trend publishes fiscal-period totals only; special periods 13–16 stay separate and are never drawn as calendar months.',
      },
      {
        id: 'allocation',
        title: 'Allocation',
        status: 'upcoming',
        reason: 'An AllocationService read service and an Allocation report page are not published yet; the allocation measure is synthetic only and its SAP EKKN mapping is not certified.',
        owner: 'owner assignment pending',
      },
    ],
  },
];

export const areaById = new Map(AREAS.map((area) => [area.id, area]));

export const areaName = (id) => areaById.get(id)?.name ?? null;

export const areaTitle = (id) => {
  const area = areaById.get(id);
  return area ? (area.title ?? area.name) : null;
};
