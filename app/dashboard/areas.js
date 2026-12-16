// The business areas that group the dashboard's reports. Pure data (no React) so Node tests can import it.
// `today` and `areas` are classified as reference (area null) until UI-15 and UI-6 retire them.
export const AREAS = [
  { id: 'procurement', name: 'Procurement', icon: '▣', blurb: 'Purchase orders, receipts and commitments across the selected companies.', order: 1 },
  { id: 'payables', name: 'Payables', icon: '▥', blurb: 'Supplier invoices, payments and invoice timing across the selected companies.', order: 2 },
  { id: 'projects', name: 'Projects & subcontracts', icon: '▦', blurb: 'Down payment chain summaries and their individual chain records.', order: 3 },
  { id: 'suppliers', name: 'Suppliers', icon: '▧', blurb: 'Spend and purchase order activity grouped by supplier.', order: 4 },
  { id: 'group-finance', name: 'Group finance', icon: '▨', blurb: 'Company-level invoicing and fiscal period trends across the group.', order: 5 },
];

export const areaById = new Map(AREAS.map((area) => [area.id, area]));

export const areaName = (id) => areaById.get(id)?.name ?? null;
