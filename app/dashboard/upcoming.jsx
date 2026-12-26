// Navigation only. These destinations have no published screen or service action yet for the described view.
const groups = [
  ['procurement', 'Procurement', [
    ['no-receipt', 'PO lines with no receipt', 'The eligible line detail and receipt evidence for this exception are not available yet.'],
    ['po-detail', 'PO detail', 'The full purchase-order item list with description, quantity and unit of measure is not available yet. Published order-line amounts can be opened from Open Commitment and PO Overview.'],
    ['open-commitment-detail', 'Open Commitment detail', 'Order-line amounts can be viewed from Open Commitment. Document assignments, delivery dates and receipt/invoice history actions are not wired on the page yet.'],
    ['requisitions', 'Requisitions', 'Requisition backlog and release information are not available yet.'],
    ['delivery-performance', 'Delivery performance', 'The schedule-line measures needed for this view are not available yet.'],
    ['contracts', 'Contracts and renewals', 'Contract utilisation and renewal measures are not available yet.'],
  ]],
  ['payables', 'Payables', [
    ['payables-overview', 'Payables', 'The separate payables overview needs published payables measures and coverage.'],
    ['ap-worklist', 'Invoices and AP worklist', 'The supported invoice worklist and its source coverage are still pending.'],
    ['supplier-accounts', 'Supplier account detail', 'The supplier account detail service is not available yet.'],
    ['due-dates', 'Due dates and timeliness', 'Due-date and timeliness information has not been extracted yet.'],
    ['blocked-parked', 'Blocked and parked invoices', 'Block reasons and parked-invoice coverage are not available yet.'],
  ]],
  ['suppliers', 'Suppliers', [
    ['vendors-360', 'Suppliers 360', 'A combined supplier view needs a distinct service for spend, open orders and other supplier activity. PO counts alone do not provide it.'],
    ['concentration', 'Supplier concentration', 'The ranked supplier-spend measures needed for concentration are not available yet.'],
  ]],
  ['projects', 'Projects', [
    ['project-cost', 'Project and WBS costs', 'A draft is under Project margin (draft). Confirmed project cost measures are not available yet.'],
    ['wbs-margin', 'WBS margin', 'The margin definition and supporting measures are still pending.'],
    ['cost-centres', 'Cost centre analysis', 'The account-assignment and actual-line measures are not available yet.'],
  ]],
  ['finance', 'Finance', [
    ['spend-analysis', 'Spend analysis', 'The supported pivot dimensions and ranked spend measures are still pending.'],
    ['gl-spend', 'G/L spend', 'The general-ledger spend measures are not available yet.'],
    ['trial-balance', 'Trial balance', 'The trial-balance definition and source coverage are still pending.'],
    ['capex-opex', 'CAPEX / OPEX', 'The approved mapping and measures are not available yet.'],
    ['accruals', 'Accruals', 'The accrual rule and candidate rows are not available yet.'],
    ['month-end', 'Month-end close', 'The close measures and supporting evidence are not available yet.'],
    ['eur-group', 'EUR group view on every report', 'Group EUR is available on the reports that have an EUR view. Reports without one, such as Recoverable money and Invoiced by company, still show their own currencies only.'],
  ]],
  ['operations', 'Operations', [
    ['process-health', 'Process health', 'The stage measures needed for process health are not available yet.'],
    ['work-waiting', 'Where work is waiting', 'The stage-level waiting evidence is not available yet.'],
    ['document-flow', 'Document flow', 'The linked document-flow service is not available yet.'],
    ['my-documents', 'My documents', 'The approved user-to-document mapping and view are still pending.'],
    ['non-sap', 'Non-SAP datasets', 'The dataset registration and validated upload workflow are not available yet.'],
    ['collaboration', 'Collaboration', 'Comments and follow-up workflows are not available yet.'],
  ]],
  ['reports', 'Reports', [
    ['explore', 'Explore', 'The saved pivot and export contract is not available yet.'],
    ['layouts', 'Card library and saved layouts', 'Personal layouts and saved views are not available yet.'],
  ]],
  ['admin-settings', 'Administration', [
    ['alerts', 'Alerts and runbook', 'Alert delivery and runbook controls are not available yet.'],
    ['name-look', 'Name and look', 'Audited product and module naming controls are not available yet.'],
    ['release-records', 'Release records', 'The release evidence record service is not available yet.'],
  ]],
  ['data-feeds', 'Administration', [
    ['data-quality', 'Data Quality', 'Last-good and failed-load reconciliation controls and SAP control totals are not available yet.'],
    ['data-pulls', 'Data pulls', 'The approved run and scheduling workflow is not available yet.'],
    ['technical-query', 'Technical query access', 'The separately authorised technical query workflow is not available yet.'],
  ]],
];

export const upcoming = groups.flatMap(([parent, group, entries]) => entries.map(([id, title, description]) => ({
  id: 'upcoming-' + id, title, description, parent, group,
  admin: parent === 'admin-settings' || parent === 'data-feeds',
})));

export function UpcomingBadge() {
  return <span className="upcoming-badge">Upcoming</span>;
}

export function UpcomingLinks({ entries, onNavigate }) {
  if (!entries.length) return null;
  return <ul className="upcoming-links">{entries.map((entry) => <li key={entry.id}>
    <button type="button" className="upcoming-link" onClick={() => onNavigate(entry.id)}>
      <span><strong>{entry.title}</strong><small>{entry.description}</small></span><UpcomingBadge />
    </button>
  </li>)}</ul>;
}

export function UpcomingPage({ entry, onBack, backLabel }) {
  return <section className="page-panel panel upcoming-page">
    <p className="eyebrow">{entry.group}</p>
    <h1 tabIndex={-1}>{entry.title}</h1>
    <p><UpcomingBadge /></p>
    <p>{entry.description}</p>
    <p className="muted">This destination has no published view or data to show yet.</p>
    <button type="button" className="button" onClick={onBack}>Back to {backLabel}</button>
  </section>;
}
