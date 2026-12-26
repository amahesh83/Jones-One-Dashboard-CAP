// The draft project margin report: the projects of the chosen companies, one project's WBS elements and cost, and the
// order lines of one element. Every figure is the service's own text; nothing is added up, rounded or converted here.
import { useCallback, useEffect, useState } from 'react';
import { actionWithCsrf, request, save, text } from '../../api.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { isUnpublishedFailure, isVersionChangedFailure } from '../../service-state.js';
import { panelStateForFailure } from '../po-overview/procurement-cf.js';
import {
  COMMITMENT_NAME, COST_LINE_COLUMNS, CURRENCY_NOTE, DRAFT_NOTE, EXPORT_NOTE, FILES, GROUP_NOTE, LINE_HEADINGS, LINES_NOTE, LINES_TITLE,
  NOT_INCLUDED_NOTE, ORDERS, SERVICE, activityNote, commitmentNote, costHeadings, costLineHeadings, costLinesNote, costLinesScope,
  costLinesTitle, costLinesToggle, groupTitle, groupsNote, hiddenText, leftOutNotes, noCostLines, partNote, percentText, periodNames,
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

// A retry repeats the request. After a newer publication that would be refused again, so a refresh drops the old version.
function Failure({ error, onRetry, onRefresh, subject }) {
  if (isUnpublishedFailure(error)) {
    return <ReportStatePanel state="unpublished" reason="Project figures have not been published for this selection." />;
  }
  if (isVersionChangedFailure(error)) {
    return <ReportStatePanel state="error" title="Version changed" reason="The data has changed since this view was loaded."
      retryLabel="Refresh" onRetry={onRefresh} />;
  }
  return <ReportStatePanel {...panelStateForFailure(error, { subject })} onRetry={onRetry} />;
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
            <thead><tr>
              <th scope="col" className="amount">{costHeadings(year).requisition}</th>
              <th scope="col" className="amount">{costHeadings(year).purchase_order}</th>
            </tr></thead>
            <tbody><tr>
              <td className="amount"><Money value={row.requisition} company={company} label={costHeadings(year).requisition} /></td>
              <td className="amount"><Money value={row.purchase_order} company={company} label={costHeadings(year).purchase_order} /></td>
            </tr></tbody>
          </Table>
        </>
      )}
    </div>
  );
}

function CostLines({ company, project, wbs, wbsNumber, version, year, onRefresh }) {
  const [open, setOpen] = useState(false);
  const [marker, setMarker] = useState('');
  const [state, retry] = useAction('lines', open ? { company, project, wbs, expected_version: version, marker } : null);
  const title = costLinesTitle(year);
  const headings = costLineHeadings(year);
  return (
    <div className="project-costs-section">
      <button type="button" className="project-costs-link" aria-expanded={open} onClick={() => setOpen(!open)} title={costLinesNote(year)}>
        {costLinesToggle(year, open)}
      </button>
      {open && (
        <>
          <p className="project-costs-note">{costLinesNote(year)}</p>
          {wbs && wbsNumber && <p className="project-costs-note">{costLinesScope(year, wbsNumber)}</p>}
          {state.status === 'loading' && <ReportStatePanel state="loading" />}
          {state.status === 'error' && <Failure error={state.error} onRetry={retry} onRefresh={onRefresh} subject="Cost and revenue lines" />}
          {state.status === 'ready' && state.body.state === 'WAITING' && (
            <ReportStatePanel state="error" title="Figures held back"
              reason="The stored lines and totals of this project do not agree, so no lines are shown." onRetry={retry} />
          )}
          {state.status === 'ready' && state.body.state === 'READY' && (
            <>
              <h3>{title}</h3>
              {state.body.rows.length === 0
                ? <p className="project-costs-note">{noCostLines(year)}</p>
                : (
                  <Table label={title}>
                    <thead><tr>
                      <th scope="col">WBS element</th><th scope="col">Name</th><th scope="col">Cost group</th><th scope="col">Cost element</th>
                      {COST_LINE_COLUMNS.map((key) => <th key={key} scope="col" className="amount">{headings[key]}</th>)}
                    </tr></thead>
                    <tbody>{state.body.rows.map((row) => (
                      <tr key={`${row.wbs}|${row.cost_element}|${row.fiscal_year}`}>
                        <th scope="row">{row.wbs_number ?? row.wbs}</th>
                        <td>{row.wbs_name}</td>
                        <td>{groupTitle(row)}</td>
                        <td>{row.cost_element} {row.name ?? ''}</td>
                        {COST_LINE_COLUMNS.map((key) => (
                          <td key={key} className="amount">
                            <Money value={row[key]} company={company} label={headings[key]} />
                          </td>
                        ))}
                      </tr>
                    ))}</tbody>
                  </Table>
                )}
              <div className="project-costs-pager">
                <span>{state.body.total_lines} {state.body.total_lines === 1 ? 'line' : 'lines'} in fiscal year {year}.</span>
                <button type="button" className="button" disabled={!marker} onClick={() => setMarker('')}>First page</button>
                <button type="button" className="button" disabled={!state.body.next_marker} onClick={() => setMarker(state.body.next_marker)}>Next page</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function OrderLines({ company, project, wbs, version, onRefresh }) {
  const [marker, setMarker] = useState('');
  const [state, retry] = useAction('orderLines', { company, project, wbs, expected_version: version, marker });
  if (state.status === 'loading') return <ReportStatePanel state="loading" />;
  if (state.status === 'error') return <Failure error={state.error} onRetry={retry} onRefresh={onRefresh} subject="Order lines" />;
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
                {Object.values(LINE_HEADINGS).map((heading) => <th key={heading} scope="col" className="amount">{heading}</th>)}
                <th scope="col">Note</th>
              </tr></thead>
              <tbody>{body.rows.map((row) => (
                <tr key={`${row.document_number}-${row.item}`}>
                  <th scope="row">{row.document_number}</th>
                  <td>{row.item}</td>
                  <td>{row.company_code}</td>
                  <td>{row.supplier_name ? `${row.supplier_name} (${row.supplier_code})` : row.supplier_code ?? '—'}</td>
                  <td>{row.currency}</td>
                  {Object.entries(LINE_HEADINGS).map(([key, heading]) => (
                    <td key={key} className="amount">
                      {row[key] === null || row[key] === undefined ? '—'
                        : <ReportNumber value={row[key]} role="amount" iso={row.currency} company={row.company_code} label={heading} />}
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
  // The version the next read must match: the one on screen, and none after a refresh.
  const [pinned, setPinned] = useState(version);
  const [state, retry] = useAction('project', { company, project, wbs, expected_version: pinned ?? undefined });
  const refresh = () => { setPinned(null); retry(); };
  const back = <button type="button" className="button" onClick={onBack}>Back to all projects</button>;
  if (state.status === 'loading' && !state.body) return <>{back}<ReportStatePanel state="loading" /></>;
  if (state.status === 'error') return <>{back}<Failure error={state.error} onRetry={retry} onRefresh={refresh} subject="This project" /></>;
  const body = state.body;
  if (body.state !== 'READY') {
    return <>{back}<ReportStatePanel state="error" title="Figures held back" reason="The stored figures of this project do not agree with each other, so nothing is shown." onRetry={retry} /></>;
  }
  const year = body.fiscal_year;
  const chosen = body.wbs.find((row) => row.wbs === state.asked.wbs);
  const costLabel = `Cost by cost group and cost element${chosen ? `, ${chosen.wbs_number ?? chosen.wbs}` : ''}`;
  const headings = costHeadings(year);
  const choose = (next) => { setPinned(body.version); setWbs(next); };
  const costCells = (row) => COST_COLUMNS.map((key) => <td key={key} className="amount"><Money value={row[key]} company={company} label={headings[key]} /></td>);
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
                <button type="button" className="project-costs-link" aria-pressed={row.wbs === wbs} onClick={() => choose(row.wbs === wbs ? '' : row.wbs)}>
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
            {COST_COLUMNS.map((key) => <th key={key} scope="col" className="amount">{headings[key]}</th>)}
          </tr></thead>
          <tbody>{body.cost_groups.map((group) => [
            <tr key={`${group.group_code}|${group.group_name}`} className="group-row">
              <th scope="rowgroup">{groupTitle(group)}</th>
              {costCells(group)}
            </tr>,
            ...group.elements.map((row) => (
              <tr key={`${group.group_code}|${row.cost_element}`} className="element-row">
                <th scope="row">{row.cost_element} {row.name ?? ''}</th>
                {costCells(row)}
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
                <td className="amount"><Money value={row.revenue} company={company} label={`Revenue, to end of ${year}`} /></td>
                <td className="amount"><Money value={row.revenue_year} company={company} label={`Revenue, ${year}`} /></td>
              </tr>
            ))}</tbody>
          </Table>
        </section>
      )}
      <CostLines key={`${wbs}|${body.version}`} company={company} project={project} wbs={wbs} wbsNumber={chosen?.wbs_number}
        version={body.version} year={year} onRefresh={refresh} />
      {wbs && <OrderLines key={`${wbs}|${body.version}`} company={company} project={project} wbs={wbs} version={body.version} onRefresh={refresh} />}
    </>
  );
}

function ProjectList({ companies, asked, onAsked, onOpen }) {
  const [typed, setTyped] = useState(asked.search);
  // A later page is of the same publication as the first one, so it names that version with its marker.
  const [state, retry] = useAction('projects', { companies, search: asked.search, order_by: asked.order_by, marker: asked.marker,
    expected_version: asked.marker ? asked.version : undefined });
  const refresh = () => { onAsked({ ...asked, marker: '', version: undefined }); retry(); };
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
  if (state.status === 'loading') return <>{form}<ReportStatePanel state="loading" /></>;
  if (state.status === 'error') return <>{form}<Failure error={state.error} onRetry={retry} onRefresh={refresh} subject="Projects" /></>;
  const body = state.body;
  const year = body.fiscal_year;
  return (
    <>
      <section className="project-costs-section">
        <h2>By company</h2>
        <p className="project-costs-note">{activityNote(year)}</p>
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
          <button type="button" className="button" disabled={!body.next_marker} onClick={() => onAsked({ ...asked, marker: body.next_marker, version: body.version })}>Next page</button>
        </div>
      </section>
    </>
  );
}

// The files are made by the server, of the version named here; a newer one is refused until this is read again.
function Exports({ companies }) {
  const [state, retry] = useAction('projects', { companies });
  const exporting = useExportRun();
  const [failure, setFailure] = useState(null);
  const again = () => { setFailure(null); retry(); };
  if (state.status === 'loading') return <ReportStatePanel state="loading" />;
  if (state.status === 'error') return <Failure error={state.error} onRetry={again} onRefresh={again} subject="Exports" />;
  const { version, fiscal_year: year } = state.body;
  async function download(file, format) {
    setFailure(null);
    try {
      const response = await request(`${SERVICE}${file.call}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `${file.file}_v${version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      setFailure(error);
    }
  }
  return (
    <section className="project-costs-section">
      <h2>Exports</h2>
      <p className="project-costs-note">{EXPORT_NOTE} {EXPORT_LIMIT_TEXT}</p>
      <p className="project-costs-note">Data version {version}, fiscal years to {year}.</p>
      {failure && <Failure error={failure} onRetry={() => setFailure(null)} onRefresh={again} subject="The export" />}
      {FILES.map((file) => (
        <div key={file.call} role="group" aria-label={`Export ${file.label}`}>
          <h3>{file.label}</h3>
          <p className="project-costs-note">{file.note}</p>
          <div className="project-costs-pager">
            {[['csv', 'CSV'], ['xlsx', 'Excel']].map(([format, name]) => (
              <button key={format} type="button" className="button" disabled={exporting.running([file.call, format])}
                onClick={() => exporting.run([file.call, format], () => download(file, format))}>Export {name}</button>
            ))}
          </div>
        </div>
      ))}
      {exporting.status}
    </section>
  );
}

const NOTES = notesFor('project-costs');
const FIRST = { search: '', order_by: 'PROJECT', marker: '' };

// What is being looked at, kept while another tab is shown. It starts again when other companies are chosen.
function useLook(companies) {
  const [look, setLook] = useState({ companies, asked: FIRST, open: null });
  const current = look.companies === companies ? look : { companies, asked: FIRST, open: null };
  return [current, (change) => setLook({ ...current, ...change })];
}

function Page({ view }) {
  const companies = view ? String(view.companies) : '';
  const [look, setLook] = useLook(companies);
  const choose = <ReportStatePanel state="empty" title="No companies chosen" reason="Choose your companies to see their projects." />;
  const content = (
    <>
      <p className="project-costs-draft" role="note">{DRAFT_NOTE} {GROUP_NOTE}</p>
      <p className="project-costs-note">{NOT_INCLUDED_NOTE}</p>
      <p className="project-costs-note">{CURRENCY_NOTE} The date range of the dashboard does not apply.</p>
      {!view && choose}
      {view && (look.open
        ? <ProjectDetail key={companies} {...look.open} onBack={() => setLook({ open: null })} />
        : <ProjectList key={companies} companies={view.companies} asked={look.asked} onAsked={(asked) => setLook({ asked })}
          onOpen={(open) => setLook({ open })} />)}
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
        tabs={['overview', 'exports']}
        overview={content}
        exports={view ? <Exports key={companies} companies={view.companies} /> : choose}
        footNote="Source: published project figures · Draft, not reconciled to SAP · Read only"
      />
    </div>
  );
}

export default { id: 'project-costs', title: 'Project margin (draft)', order: 82, area: 'projects', kind: 'report', Page };
