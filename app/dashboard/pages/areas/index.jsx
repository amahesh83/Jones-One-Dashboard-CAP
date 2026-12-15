import styles from './styles.js';

const AREAS = [
  {
    id: 'finance',
    title: 'Finance',
    icon: 'ƒ',
    reports: [],
    planned: ['General ledger spend', 'Trial balance', 'Month-end close', 'Accruals'],
  },
  {
    id: 'projects',
    title: 'Projects',
    icon: '▦',
    reports: [],
    planned: ['Project costs', 'Work breakdown structure (WBS)', 'Cost centre analysis'],
  },
  {
    id: 'payables',
    title: 'Payables',
    icon: '▤',
    reports: ['Invoiced', 'Paid', 'Invoice Timing'],
    planned: ['Due dates', 'Payment timeliness', 'Blocked and parked invoices'],
  },
  {
    id: 'procurement',
    title: 'Procurement',
    icon: '↗',
    reports: ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Received', 'Commitment Ageing', 'Down Payment Chains'],
    planned: ['Requisitions', 'Delivery performance', 'Contract renewals'],
  },
  {
    id: 'suppliers',
    title: 'Suppliers',
    icon: '◎',
    reports: [],
    planned: ['Vendor 360', 'Concentration', 'Payment chains'],
  },
  {
    id: 'operations',
    title: 'Operations',
    icon: '◈',
    reports: [],
    planned: ['Process health', 'Waiting times', 'Document flow'],
  },
];

function registeredReportTitles() {
  return new Set([...document.querySelectorAll('nav[aria-label="Registered reports"] button.report-link')]
    .map((button) => button.firstElementChild?.textContent?.trim())
    .filter(Boolean));
}

function openRegisteredReport(title) {
  const route = [...document.querySelectorAll('nav[aria-label="Registered reports"] button.report-link')]
    .find((button) => button.firstElementChild?.textContent?.trim() === title);
  if (!route) return;
  route.click();
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const heading = document.querySelector('main .report-page h1');
    if (heading?.textContent?.trim() !== title) return;
    heading.tabIndex = -1;
    heading.focus();
  }));
}

function AreaCard({ area, availableReports }) {
  const reports = area.reports.filter((title) => availableReports.has(title));
  return (
    <article className="business-area-card panel" aria-labelledby={`business-area-${area.id}`}>
      <header className="business-area-heading">
        <span className="business-area-icon" aria-hidden="true">{area.icon}</span>
        <h2 id={`business-area-${area.id}`}>{area.title}</h2>
        <span className={`business-area-status${reports.length ? ' is-available' : ''}`}>
          {reports.length ? 'Reports available' : 'Planned'}
        </span>
      </header>

      {reports.length > 0 ? (
        <nav className="business-area-reports" aria-label={`Available reports for ${area.title}`}>
          {reports.map((title) => (
            <button className="business-area-report" type="button" key={title}
              aria-label={`Open ${title} report`} onClick={() => openRegisteredReport(title)}>
              <span>{title}</span><span className="business-area-arrow" aria-hidden="true">›</span>
            </button>
          ))}
        </nav>
      ) : (
        <p className="business-area-empty">No report is registered for this area yet.</p>
      )}

      <section className="business-area-planned" aria-label={`Planned coverage for ${area.title}`}>
        <h3>Planned coverage</h3>
        <p>{area.planned.join(' · ')}</p>
        <p className="business-area-no-data">Planned items have no data in this prototype.</p>
      </section>
    </article>
  );
}

function Page() {
  const availableReports = registeredReportTitles();
  return <>
    <style>{styles}</style>
    <section className="business-areas" aria-label="Business areas directory">
      <header className="business-areas-intro">
        <p className="business-areas-eyebrow">ENTERPRISE ANALYTICS</p>
        <p>Open an available report or explore planned coverage. Planned items have no data in this prototype.</p>
      </header>
      <div className="business-areas-grid">
        {AREAS.map((area) => <AreaCard key={area.id} area={area} availableReports={availableReports} />)}
      </div>
    </section>
  </>;
}

export default { id: 'areas', title: 'Business areas', order: 1, scopeFree: true, Page };
