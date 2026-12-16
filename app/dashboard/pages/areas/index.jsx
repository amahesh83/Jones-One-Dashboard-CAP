import styles from './styles.js';
import { upcoming, UpcomingLinks } from '../../upcoming.jsx';

const AREAS = [
  { id: 'finance', title: 'Finance', icon: 'ƒ', reports: ['Fiscal Trend'] },
  { id: 'projects', title: 'Projects', icon: '▦', reports: [] },
  { id: 'payables', title: 'Payables', icon: '▤', reports: ['Invoiced', 'Paid', 'Invoice Timing'] },
  { id: 'procurement', title: 'Procurement', icon: '↗', reports: ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Received', 'Commitment Ageing', 'Down Payment Chains', 'Down Payment Chain List'] },
  { id: 'suppliers', title: 'Suppliers', icon: '◎', reports: [] },
  { id: 'operations', title: 'Operations', icon: '◈', reports: ['People'] },
];

function registeredReportTitles() {
  return new Set([...document.querySelectorAll('nav[aria-label="Registered reports"] button.report-link')]
    .map((button) => button.firstElementChild?.textContent?.trim()).filter(Boolean));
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

function AreaCard({ area, availableReports, onNavigate }) {
  const reports = area.reports.filter((title) => availableReports.has(title));
  const planned = upcoming.filter((entry) => entry.parent === area.id);
  return <article className="business-area-card panel" aria-labelledby={'business-area-' + area.id}>
    <header className="business-area-heading">
      <span className="business-area-icon" aria-hidden="true">{area.icon}</span>
      <h2 id={'business-area-' + area.id}>{area.title}</h2>
      <span className={'business-area-status' + (reports.length ? ' is-available' : '')}>
        {reports.length ? 'Reports available' : 'Upcoming'}
      </span>
    </header>
    {reports.length > 0 && <nav className="business-area-reports" aria-label={'Available reports for ' + area.title}>
      {reports.map((title) => <button className="business-area-report" type="button" key={title}
        aria-label={'Open ' + title + ' report'} onClick={() => openRegisteredReport(title)}>
        <span>{title}</span><span className="business-area-arrow" aria-hidden="true">›</span>
      </button>)}
    </nav>}
    <section className="business-area-planned" aria-label={'Upcoming for ' + area.title}>
      <h3>Upcoming</h3>
      <UpcomingLinks entries={planned} onNavigate={onNavigate} />
    </section>
  </article>;
}

function Page({ onNavigate }) {
  const availableReports = registeredReportTitles();
  return <>
    <style>{styles}</style>
    <section className="business-areas" aria-label="Business areas directory">
      <header className="business-areas-intro">
        <p className="business-areas-eyebrow">ENTERPRISE ANALYTICS</p>
        <p>Open an available report or see what is coming next in each area.</p>
      </header>
      <div className="business-areas-grid">
        {AREAS.map((area) => <AreaCard key={area.id} area={area} availableReports={availableReports} onNavigate={onNavigate} />)}
      </div>
    </section>
  </>;
}

export default { id: 'areas', title: 'Business areas', order: 1, scopeFree: true, area: null, kind: 'reference', Page };
