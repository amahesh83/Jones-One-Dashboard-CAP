// Navigation only. These destinations have no published screen or service action yet.
const groups = [
  ['procurement', 'Procurement', [
    ['no-receipt', 'PO lines with no receipt', 'The eligible line detail and receipt evidence for this exception are not available yet.'],
    ['po-detail', 'PO detail', 'The order-line list and its reconciliation contract are still pending.'],
    ['open-commitment-detail', 'Open Commitment detail', 'The line-level amounts needed to explain the grouped report are not available yet.'],
    ['requisitions', 'Requisitions', 'Requisition backlog and release information are not available yet.'],
    ['delivery-performance', 'Delivery performance', 'The schedule-line measures needed for this view are not available yet.'],
    ['contracts', 'Contracts and renewals', 'Contract utilisation and renewal measures are not available yet.'],
    ['chain-list', 'Down payment chain list', 'The chain-level list is awaiting its separate service and screen contract.'],
  ]],
  ['payables', 'Payables', [
    ['payables-overview', 'Payables', 'The separate payables overview needs published payables measures and coverage.'],
    ['ap-worklist', 'Invoices and AP worklist', 'The supported invoice worklist and its source coverage are still pending.'],
    ['supplier-accounts', 'Supplier account detail', 'The supplier account detail service is not available yet.'],
    ['invoice-ageing', 'Supplier invoice ageing', 'The AP invoice-ageing measures and evidence are still pending.'],
    ['incomplete-origin', 'Incomplete invoice origin', 'The separate invoice-origin rule and contributing rows are still pending.'],
    ['due-dates', 'Due dates and timeliness', 'Due-date and timeliness information has not been extracted yet.'],
    ['blocked-parked', 'Blocked and parked invoices', 'Block reasons and parked-invoice coverage are not available yet.'],
  ]],
  ['suppliers', 'Suppliers', [
    ['vendors-360', 'Vendors 360', 'A combined vendor view needs a distinct service for spend, open orders and other vendor activity. PO counts alone do not provide it.'],
    ['concentration', 'Supplier concentration', 'The ranked supplier-spend measures needed for concentration are not available yet.'],
  ]],
  ['projects', 'Projects', [
    ['project-cost', 'Project and WBS costs', 'Project and work breakdown cost measures are not available yet.'],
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
    ['eur-group', 'EUR group view', 'The approved exchange-rate evidence and group conversion service are still pending.'],
  ]],
  ['operations', 'Operations', [
    ['process-health', 'Process health', 'The stage measures needed for process health are not available yet.'],
    ['work-waiting', 'Where work is waiting', 'The stage-level waiting evidence is not available yet.'],
    ['document-flow', 'Document flow', 'The linked document-flow service is not available yet.'],
    ['people', 'People', 'The role-scoped creator and ownership measures are not available yet.'],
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
