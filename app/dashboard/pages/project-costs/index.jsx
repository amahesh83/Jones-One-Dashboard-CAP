// The draft project margin report: the projects of the chosen companies, one project's WBS elements and cost, and the
// order lines of one element. Every figure is the service's own text; nothing is added up, rounded or converted here.
import { useCallback, useEffect, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { failureMessageFor, isUnpublishedFailure, isVersionChangedFailure } from '../../service-state.js';
import { panelStateForFailure } from '../po-overview/procurement-cf.js';
import {
  COMMITMENT_NAME, CURRENCY_NOTE, DRAFT_NOTE, GROUP_NOTE, LINES_NOTE, LINES_TITLE, ORDERS, SERVICE, commitmentNote,
  groupTitle, groupsNote, hiddenText, leftOutNotes, partNote, percentText, periodNames,
} from './logic.js';
import styles from './styles.js';

// One action call. A newer call makes an older answer count for nothing.
function useAction(action, payload) {
  const [state, setState] = useState({ status: 'loading' });
  const [round, setRound] = useState(0);
  const key = payload ? JSON.stringify(payload) : '';
  useEffect(() => {
    if (!key) return undefined;
    const controller = new globalThis.AbortController();
    setState((last) => ({ status: 'loading', body: last.body, asked: last.asked }));
    actionWithCsrf(SERVICE, `${SERVICE}${action}`, JSON.parse(key), { signal: controller.signal })
      .then((response) => response.json())
      .then((body) => { if (!controller.signal.aborted) setState({ status: 'ready', body, asked: JSON.parse(key) }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ status: 'error', error }); });
    return () => controller.abort();
  }, [action, key, round]);
  return [state, useCallback(() => setRound((value) => value + 1), [])];
}

function Failure({ error, onRetry, subject }) {
  if (isUnpublishedFailure(error)) {
    return <ReportStatePanel state="unpublished" message="Project figures have not been published for this selection." onRetry={onRetry} />;
  }
  if (isVersionChangedFailure(error)) {
    return <ReportStatePanel state="stale" message="The data has changed since this view was loaded. Refresh to load the latest version." onRetry={onRetry} />;
  }
  const panel = panelStateForFailure(error, { subject });
  return <ReportStatePanel {...panel} message={failureMessageFor(error, subject, `${subject} could not be loaded`)} onRetry={onRetry} />;
}

function Money({ value, label, company }) {
  return <ReportNumber value={value} role="amount" iso="EUR" company={company} label={label} />;
}

const FIGURES = [['revenue', 'Revenue'], ['cost', 'Actual cost'], ['margin', 'Margin']];
// Requisitions and orders are never shown as one sum.
const COST_COLUMNS = ['cost', 'cost_year', 'requisition', 'purchase_order'];

function LeftOut({ left }) {
  return leftOutNotes(left).map((note) => (
    <p key={note.key} className="project-costs-note">
      {note.text} {note.company && <Money value={note.amount} company={note.company} label="Amount in no figure" />}
    </p>
  ));
}

// The two periods side by side, each clearly named.
function PeriodHead({ year, leading }) {
  const names = periodNames(year);
  return (
    <thead>
      <tr>
        {leading.map((label) => <th key={label} scope="col" rowSpan={2}>{label}</th>)}
        <th scope="colgroup" colSpan={4} className="period">{names.toEnd}</th>
        <th scope="colgroup" colSpan={4} className="period">{names.year}</th>
      </tr>
      <tr>
        {['', '_year'].map((suffix) => [...FIGURES.map(([key, label]) => (
          <th key={key + suffix} scope="col" className={`amount${key === 'revenue' ? ' period' : ''}`}>{label}</th>
        )), <th key={`percent${suffix}`} scope="col" className="amount">Margin %</th>])}
      </tr>
    </thead>
  );
}

function PeriodCells({ row, year, company }) {
  const names = periodNames(year);
  return [['', names.toEnd, `to end of ${year}`], ['_year', names.year, `in ${year}`]].map(([suffix, period, without]) => [
    ...FIGURES.map(([key, label]) => (
      <td key={key + suffix} className={`amount${key === 'revenue' ? ' period' : ''}`}>
        <Money value={row[`${key}${suffix}`]} company={company} label={`${label}, ${period}`} />
      </td>
    )),
    <td key={`percent${suffix}`} className="amount">{percentText(row[`margin_percent${suffix}`], row[`revenue${suffix}`], without)}</td>,
  ]);
}

function Table({ label, children }) {
  return <div className="project-costs-wrap" tabIndex={0} role="region" aria-label={label}><table aria-label={label}>{children}</table></div>;
}

function Commitment({ row, year, company, open, setOpen }) {
  return (
    <div className="project-costs-section">
      <button type="button" className="project-costs-link" aria-expanded={open} onClick={() => setOpen(!open)} title={commitmentNote(year)}>
        {open ? `Hide ${COMMITMENT_NAME.toLowerCase()}` : `Show ${COMMITMENT_NAME.toLowerCase()}`}
      </button>
      {open && (
        <>
          <p className="project-costs-note">{commitmentNote(year)}</p>
          <Table label={`${COMMITMENT_NAME}, dated up to ${year}`}>
            <thead><tr><th scope="col" className="amount">Requisitions, dated up to {year}</th><th scope="col" className="amount">Purchase orders, dated up to {year}</th></tr></thead>
            <tbody><tr>
              <td className="amount"><Money value={row.requisition} company={company} label="Requisitions" /></td>
              <td className="amount"><Money value={row.purchase_order} company={company} label="Purchase orders" /></td>
            </tr></tbody>
          </Table>
        </>
      )}
    </div>
  );
}

function OrderLines({ company, project, wbs, version }) {
  const [marker, setMarker] = useState('');
  const [state, retry] = useAction('orderLines', { company, project, wbs, expected_version: version, marker });
  if (state.status === 'loading') return <ReportStatePanel state="loading" message="Loading order lines…" />;
  if (state.status === 'error') return <Failure error={state.error} onRetry={retry} subject="Order lines" />;
  const body = state.body;
  return (
    <section className="project-costs-section">
      <h2>{LINES_TITLE(body.fiscal_year)}</h2>
      <p className="project-costs-note">{LINES_NOTE}</p>
      {body.state === 'NOT_AVAILABLE' && <p className="project-costs-note">Order lines are not available for this data load.</p>}
      {body.state === 'READY' && (
        <>
          {body.rows.length === 0 && <p className="project-costs-note">No order lines in your companies for this element.</p>}
          {body.rows.length > 0 && (
            <Table label={LINES_TITLE(body.fiscal_year)}>
              <thead><tr>
                <th scope="col">Order</th><th scope="col">Item</th><th scope="col">Company</th><th scope="col">Supplier</th><th scope="col">Currency</th>
                <th scope="col" className="amount">Net</th><th scope="col" className="amount">Received</th>
                <th scope="col" className="amount">Invoiced</th><th scope="col" className="amount">Open</th><th scope="col">Note</th>
              </tr></thead>
              <tbody>{body.rows.map((row) => (
                <tr key={`${row.document_number}-${row.item}`}>
                  <th scope="row">{row.document_number}</th>
                  <td>{row.item}</td>
                  <td>{row.company_code}</td>
                  <td>{row.supplier_name ? `${row.supplier_name} (${row.supplier_code})` : row.supplier_code ?? '—'}</td>
                  <td>{row.currency}</td>
                  {['net', 'received', 'invoiced', 'open'].map((key) => (
                    <td key={key} className="amount">
                      {row[key] === null || row[key] === undefined ? '—'
                        : <ReportNumber value={row[key]} role="amount" iso={row.currency} company={row.company_code} label={key} />}
                    </td>
                  ))}
                  <td>{[row.shared ? 'This element’s part of the line' : '', row.deleted ? 'Deleted line' : ''].filter(Boolean).join('; ')}</td>
                </tr>
              ))}</tbody>
            </Table>
          )}
          {body.hidden_lines > 0 && <p className="project-costs-note">{hiddenText(body.hidden_lines)}</p>}
          <div className="project-costs-pager">
            <span>{body.total_lines} {body.total_lines === 1 ? 'line' : 'lines'} in your companies.</span>
            <button type="button" className="button" disabled={!marker} onClick={() => setMarker('')}>First page</button>
            <button type="button" className="button" disabled={!body.next_marker} onClick={() => setMarker(body.next_marker)}>Next page</button>
          </div>
        </>
      )}
    </section>
  );
}

function ProjectDetail({ company, project, version, onBack }) {
  const [wbs, setWbs] = useState('');
  const [commitmentOpen, setCommitmentOpen] = useState(false);
  const [state, retry] = useAction('project', { company, project, wbs, expected_version: version });
  const back = <button type="button" className="button" onClick={onBack}>Back to all projects</button>;
  if (state.status === 'loading' && !state.body) return <>{back}<ReportStatePanel state="loading" message="Loading the project…" /></>;
  if (state.status === 'error') return <>{back}<Failure error={state.error} onRetry={retry} subject="This project" /></>;
  const body = state.body;
  if (body.state !== 'READY') {
    return <>{back}<ReportStatePanel state="held" message="The stored figures of this project do not agree with each other, so nothing is shown." onRetry={retry} /></>;
  }
  const year = body.fiscal_year;
  const chosen = body.wbs.find((row) => row.wbs === state.asked.wbs);
  const costLabel = `Cost by cost group and cost element${chosen ? `, ${chosen.wbs_number ?? chosen.wbs}` : ''}`;
  return (
    <>
      {back}
      <section className="project-costs-section">
        <h2>{body.project_number} {body.project_name} · company {body.company_code}</h2>
        <p className="project-costs-note">{partNote(body.company_code)}</p>
        <LeftOut left={body.left_out} />
        <Table label="Project figures">
          <PeriodHead year={year} leading={['Project']} />
          <tbody><tr><th scope="row">{body.project_number}</th><PeriodCells row={body.total} year={year} company={company} /></tr></tbody>
        </Table>
        <Commitment row={body.total} year={year} company={company} open={commitmentOpen} setOpen={setCommitmentOpen} />
      </section>
      <section className="project-costs-section">
        <h2>WBS elements</h2>
        <p className="project-costs-note">Choose an element to see its cost and its order lines.</p>
        <Table label="WBS elements">
          <PeriodHead year={year} leading={['WBS element', 'Name']} />
          <tbody>{body.wbs.map((row) => (
            <tr key={row.wbs}>
              <th scope="row">
                <button type="button" className="project-costs-link" aria-pressed={row.wbs === wbs} onClick={() => setWbs(row.wbs === wbs ? '' : row.wbs)}>
                  {row.wbs_number ?? row.wbs}
                </button>
              </th>
              <td>{row.wbs_name}</td>
              <PeriodCells row={row} year={year} company={company} />
            </tr>
          ))}</tbody>
        </Table>
      </section>
      <section className="project-costs-section" aria-busy={state.status === 'loading'}>
        <h2>{costLabel}</h2>
        {groupsNote(body.groups_state) && <p className="project-costs-note">{groupsNote(body.groups_state)}</p>}
        <Table label={costLabel}>
          <thead><tr>
            <th scope="col">Cost group and cost element</th>
            <th scope="col" className="amount">Actual cost, to end of {year}</th>
            <th scope="col" className="amount">Actual cost, {year}</th>
            <th scope="col" className="amount">Requisitions, dated up to {year}</th>
            <th scope="col" className="amount">Purchase orders, dated up to {year}</th>
          </tr></thead>
          <tbody>{body.cost_groups.map((group) => [
            <tr key={`${group.group_code}|${group.group_name}`} className="group-row">
              <th scope="rowgroup">{groupTitle(group)}</th>
              {COST_COLUMNS.map((key) => <td key={key} className="amount"><Money value={group[key]} company={company} label={key} /></td>)}
            </tr>,
            ...group.elements.map((row) => (
              <tr key={`${group.group_code}|${row.cost_element}`} className="element-row">
                <th scope="row">{row.cost_element} {row.name ?? ''}</th>
                {COST_COLUMNS.map((key) => <td key={key} className="amount"><Money value={row[key]} company={company} label={key} /></td>)}
              </tr>
            )),
          ])}</tbody>
        </Table>
      </section>
      {body.revenue_elements.length > 0 && (
        <section className="project-costs-section">
          <h2>Revenue by cost element</h2>
          <Table label="Revenue by cost element">
            <thead><tr><th scope="col">Cost element</th><th scope="col" className="amount">Revenue, to end of {year}</th><th scope="col" className="amount">Revenue, {year}</th></tr></thead>
            <tbody>{body.revenue_elements.map((row) => (
              <tr key={row.cost_element}>
                <th scope="row">{row.cost_element} {row.name ?? ''}</th>
                <td className="amount"><Money value={row.revenue} company={company} label="Revenue" /></td>
                <td className="amount"><Money value={row.revenue_year} company={company} label={`Revenue ${year}`} /></td>
              </tr>
            ))}</tbody>
          </Table>
        </section>
      )}
      {wbs && <OrderLines key={wbs} company={company} project={project} wbs={wbs} version={version} />}
    </>
  );
}

function ProjectList({ companies, asked, onAsked, onOpen }) {
  const [typed, setTyped] = useState(asked.search);
  const [state, retry] = useAction('projects', { companies, search: asked.search, order_by: asked.order_by, marker: asked.marker });
  const form = (
    <form className="project-costs-controls" onSubmit={(event) => { event.preventDefault(); onAsked({ ...asked, search: typed.trim(), marker: '' }); }}>
      <label>Project number or name
        <input type="search" value={typed} maxLength={40} onChange={(event) => setTyped(event.target.value)} />
      </label>
      <button type="submit" className="button">Search</button>
      <label>Sort by
        <select value={asked.order_by} onChange={(event) => onAsked({ ...asked, order_by: event.target.value, marker: '' })}>
          {ORDERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
    </form>
  );
  if (state.status === 'loading') return <>{form}<ReportStatePanel state="loading" message="Loading projects…" /></>;
  if (state.status === 'error') return <>{form}<Failure error={state.error} onRetry={retry} subject="Projects" /></>;
  const body = state.body;
  const year = body.fiscal_year;
  return (
    <>
      <section className="project-costs-section">
        <h2>By company</h2>
        <p className="project-costs-note">All projects of each company that had a posting or commitment in {year}. There is no total across companies.</p>
        <LeftOut left={body.left_out} />
        <Table label="Totals by company">
          <PeriodHead year={year} leading={['Company', 'Projects']} />
          <tbody>{body.totals.map((row) => (
            <tr key={row.company_code}><th scope="row">{row.company_code}</th><td>{row.projects}</td><PeriodCells row={row} year={year} company={row.company_code} /></tr>
          ))}</tbody>
        </Table>
      </section>
      <section className="project-costs-section">
        <h2>Projects</h2>
        {form}
        {body.rows.length === 0 ? <p className="project-costs-note">No project matches.</p> : (
          <Table label="Projects">
            <PeriodHead year={year} leading={['Project', 'Name', 'Company']} />
            <tbody>{body.rows.map((row) => (
              <tr key={`${row.company_code}|${row.project}`}>
                <th scope="row">
                  <button type="button" className="project-costs-link" onClick={() => onOpen({ company: row.company_code, project: row.project, version: body.version })}>
                    {row.project_number ?? row.project}
                  </button>
                </th>
                <td>{row.project_name}</td>
                <td>{row.company_code}</td>
                <PeriodCells row={row} year={year} company={row.company_code} />
              </tr>
            ))}</tbody>
          </Table>
        )}
        <div className="project-costs-pager">
          <span>{body.total_projects} {body.total_projects === 1 ? 'project' : 'projects'}.</span>
          <button type="button" className="button" disabled={!asked.marker} onClick={() => onAsked({ ...asked, marker: '' })}>First page</button>
          <button type="button" className="button" disabled={!body.next_marker} onClick={() => onAsked({ ...asked, marker: body.next_marker })}>Next page</button>
        </div>
      </section>
    </>
  );
}

const NOTES = notesFor('project-costs');

function Page({ view }) {
  const [asked, setAsked] = useState({ search: '', order_by: 'PROJECT', marker: '' });
  const [open, setOpen] = useState(null);
  const content = (
    <>
      <p className="project-costs-draft" role="note">{DRAFT_NOTE} {GROUP_NOTE}</p>
      <p className="project-costs-note">{CURRENCY_NOTE} The date range of the dashboard does not apply.</p>
      {!view && <ReportStatePanel state="empty" message="Choose your companies to see their projects." />}
      {view && (open
        ? <ProjectDetail {...open} onBack={() => setOpen(null)} />
        : <ProjectList companies={view.companies} asked={asked} onAsked={setAsked} onOpen={setOpen} />)}
    </>
  );
  return (
    <div className="project-costs">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Project margin, draft"
        eyebrow="PROJECTS"
        definition={NOTES.definition}
        question="Which projects are losing margin?"
        calculation={calculationLines(NOTES)}
        tabs={['overview']}
        overview={content}
        footNote="Source: published project figures · Draft, not reconciled to SAP · Read only"
      />
    </div>
  );
}

export default { id: 'project-costs', title: 'Project margin (draft)', order: 82, area: 'projects', kind: 'report', Page };
