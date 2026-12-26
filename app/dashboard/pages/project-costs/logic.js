// What the project margin screen says, apart from its figures. Pure, so that Node tests can read it.
export const SERVICE = 'odata/v4/project-costs/';

export const DRAFT_NOTE = 'Draft: Finance has not confirmed this definition of margin, and it is not reconciled to SAP.';
export const GROUP_NOTE = 'Not a consolidated margin: sales and costs between group companies are included.';
export const COMMITMENT_NAME = 'Project commitment';
export const commitmentNote = (year) => `Purchase requisitions and orders that SAP holds on the project, dated up to ${year}, `
  + 'as they stood at the data load. Later years are not read. Not the app’s Open Commitment, and not part of the margin.';
export const partNote = (company) => `These are company ${company}’s part of the project. Elements of another company are not in them.`;

const many = (count, one, more) => `${count} ${count === 1 ? one : more}`;

/** What the figures leave out, in words. Amounts of other postings are shown beside their company's sentence. */
export function leftOutNotes(left) {
  const notes = [];
  if (left?.unplaced_elements) notes.push({ key: 'unplaced', text: `${many(left.unplaced_elements, 'WBS element has no company and is', 'WBS elements have no company and are')} in no figure.` });
  if (left?.unmatched_rows) notes.push({ key: 'unmatched', text: `${many(left.unmatched_rows, 'project total belongs to no loaded WBS element and is', 'project totals belong to no loaded WBS element and are')} in no figure.` });
  for (const row of left?.other_postings ?? []) {
    notes.push({ key: `other-${row.company_code}`, company: row.company_code, amount: row.amount,
      text: `Company ${row.company_code}: ${many(row.postings, 'actual posting is', 'actual postings are')} marked neither cost nor revenue and in no figure. Amount:` });
  }
  return notes;
}
export const NOT_INCLUDED_NOTE = 'Contract value, costs to come and a projected margin are not included in this report.';
export const activityNote = (year) => `Projects with activity in ${year}: those with a posting or commitment dated that year. `
  + 'There is no total across companies.';

/** The column headings of an element's amounts. A screen reader is given the same words with each amount. */
export const costHeadings = (year) => ({ cost: `Actual cost, to end of ${year}`, cost_year: `Actual cost, ${year}`,
  requisition: `Requisitions, dated up to ${year}`, purchase_order: `Purchase orders, dated up to ${year}` });
export const costLinesTitle = (year) => `Cost and revenue lines, fiscal year ${year}`;
export const costLinesToggle = (year, open) => `${open ? 'Hide' : 'Show'} ${year} lines`;
export const costLinesNote = (year) => `One stored line per WBS element and cost element for fiscal year ${year}, `
  + 'in EUR as SAP stores it. Individual SAP postings and monthly periods are not kept in this report. '
  + `Requisitions and purchase orders here are of ${year} only, not the project commitment dated up to ${year}; `
  + 'a WBS element’s order lines are listed separately.';
export const costLinesScope = (year, wbsNumber) =>
  `Fiscal year ${year} lines of WBS element ${wbsNumber} only.`;
export const noCostLines = (year) => `No stored cost or revenue lines for fiscal year ${year} in your companies.`;
export const costLineHeadings = (year) => ({ revenue: `Revenue, ${year}`, cost: `Actual cost, ${year}`,
  requisition: `Requisitions dated ${year}`, purchase_order: `Purchase orders dated ${year}` });
export const COST_LINE_COLUMNS = ['revenue', 'cost', 'requisition', 'purchase_order'];
export const LINE_HEADINGS = { net: 'Net', received: 'Received', invoiced: 'Invoiced', open: 'Open' };
export const EXPORT_NOTE = 'Each file covers every project of the chosen companies, not only those a search or a page shows. '
  + 'Names are in a file only for roles that may see names.';
/** The two files: the call that makes each, and the start of its name. */
export const FILES = [
  { call: 'exportProjectFile', file: 'jod_project-margin', label: 'Projects', note: 'One row per project and company, with the figures of the list.' },
  { call: 'exportLineFile', file: 'jod_project-margin-lines', label: 'Cost and revenue lines',
    note: 'One row per WBS element, cost element and fiscal year.' },
];
export const CURRENCY_NOTE = 'EUR as SAP stores it for each posting. The exchange rate setting of this app does not apply.';
export const LINES_TITLE = (year) => `Order lines dated ${year} for this WBS element`;
export const LINES_NOTE = 'These do not add up to the project’s figures: cost also comes from labour, invoices without an order '
  + 'and allocations, and commitment includes older orders.';

export const ORDERS = [
  { value: 'PROJECT', label: 'Company and project number' },
  { value: 'COST', label: 'Actual cost: highest first' },
  { value: 'REVENUE', label: 'Revenue: highest first' },
  { value: 'MARGIN', label: 'Margin: highest first' },
  { value: 'MARGIN_LOW', label: 'Margin: lowest first' },
];

/** The percentage as text. Without revenue there is none, and that is said rather than shown as zero. */
export function percentText(percent, revenue, period) {
  if (percent !== null && percent !== undefined && percent !== '') return `${percent}%`;
  return /^0(\.0+)?$/.test(String(revenue ?? '')) ? `No revenue ${period}` : '—';
}

export const periodNames = (year) => ({ toEnd: `Project to end of ${year}`, year: `Fiscal year ${year}` });

export function groupsNote(state) {
  if (state === 'READY') return '';
  if (state === 'NOT_SET') return 'No cost group set is named for this system, so cost elements are shown without groups.';
  if (state === 'NOT_FOUND') return 'The named cost group set is not in the loaded data, so cost elements are shown without groups.';
  return 'The named cost group set exists more than once, so cost elements are shown without groups.';
}

export function groupTitle(group) {
  if (group.group_code === '') return 'No group';
  if (group.group_code === 'SEVERAL') return `In more than one group, counted once here: ${group.group_name}`;
  return group.group_name || group.group_code;
}

export const hiddenText = (count) => (count
  ? `${count} ${count === 1 ? 'line' : 'lines'} in companies you can’t see.` : '');
