// Plain-English explanation of each measure shown in the run panel: one sentence for non-technical
// users saying what the measure is and why the run builds it. Keyed by the measure names in JOBS
// (load/run-now.ts); a test keeps this map and JOBS in step.
export const MEASURE_NOTES: Readonly<Record<string, string>> = {
  invoiced: 'Builds the Invoiced report: supplier invoices posted in the loaded year, showing how much was invoiced with and without a purchase order.',
  'fiscal-periods': "Adds period totals to the Invoiced report so figures can be compared month by month using each company's own financial calendar.",
  'incomplete-origin': 'Checks whether each company has invoices both with and without a purchase order, and flags any that are missing.',
  committed: 'Builds the Committed report: the value of purchase orders and scheduling agreements dated in the loaded year, with returns deducted.',
  received: 'Builds the Received report: goods and services received in the loaded year, valued at the purchase order price.',
  'open-commitment': 'Builds the Open Commitment report: what is still committed on purchase orders after goods received and invoices are taken off.',
  'commitment-ageing': 'Builds the Commitment Ageing report: open purchase order commitments grouped by how long ago the order was dated.',
  'po-counts': 'Builds the PO counts report: how many purchase orders and purchase order lines there were in the loaded year, by company and supplier.',
  allocation: 'Builds the Allocation report: splits purchase order amounts across the cost centres, accounts and projects they were charged to.',
  lifecycle: 'Builds the Lifecycle report: whether each purchase order line has been delivered or invoiced.',
  'invoice-timing': "Builds the Invoice timing report: how many days pass between receiving goods and receiving the supplier's invoice.",
  'down-payment-chains': 'Builds the Down payment chains report: loaded-year activity on supplier subcontract chains (certified, awaiting release, released, payable, retention held, paid, still to pay), not a year-end balance.',
  paid: 'Builds the Paid report: supplier payments and clearings in the loaded year, with reversals deducted.',
  intercompany: 'Builds the Intercompany report: what group companies bought from, sold to and paid each other in the loaded year.',
  'project-costs': 'Builds the Project costs report: revenue, actual cost, margin and commitment for each project in the loaded year.',
  people: 'Builds the People report: counts purchase orders per company for the loaded year (by document date); buyer and creator breakdowns are not available yet.',
  'payables-ageing': 'Builds the Payables ageing report: supplier invoices still open at the year end, aged by how long they have been open.',
  'recoverable-money': 'Builds the Recoverable money report: possible duplicate supplier invoices and unused credits or advances, for Finance to check.',
};

// The notes as OData rows, in the map's order (the JOBS order).
export function measureNotes(): { measure: string; note: string }[] {
  return Object.entries(MEASURE_NOTES).map(([measure, note]) => ({ measure, note }));
}
