import { useEffect, useState } from 'react';
import { request, save, text } from '../../api.js';
import { dated } from '../../date-format.js';
import { noStop } from '../../sentence.js';

// Record-level run diagnostics (F8, docs/blank-source-values.md §10 items 3-5, §12 D5/D6): per failed
// or partial measure of the latest run, the catalogue's plain sentence, fix and count, the first 20
// records, the per-load exception report and the audited CSV downloads. The server enforces the D5
// role setting and company scope on every call; this panel only mirrors it: unless the diagnostics
// service answers 200 the panel (and its tab) does not exist, exactly like the run panel for
// non-admins, and no error is shown to someone who may not see record detail.
const SUMMARY_URL = 'odata/v4/diagnostics/diagnosticsSummary()';
const SERVICE = 'odata/v4/diagnostics/';

const styles = `
.diagnostics-panel { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 21px 23px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 17px; background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); }
.diagnostics-panel h2 { margin: 0; }
.diagnostics-panel h3 { margin: 12px 0 4px; font-size: 1rem; }
.diagnostics-panel h4 { margin: 12px 0 4px; font-size: .92rem; }
.diagnostics-panel p { margin: 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.diagnostics-panel .diag-eyebrow { margin: 0; color: var(--ad-blue, #295adc); font-size: .77rem; font-weight: 650; letter-spacing: .09em; text-transform: uppercase; }
.diagnostics-panel .diag-plain { color: var(--ad-ink, #142340); font-weight: 650; }
.diagnostics-panel button { display: inline-flex; align-items: center; justify-content: center; min-height: 41px; padding: 0 14px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); cursor: pointer; font: inherit; font-size: .9rem; font-weight: 560; }
.diagnostics-panel button:hover { background: var(--ad-mist, #f0f4fb); color: var(--ad-blue, #295adc); }
.diagnostics-panel button[disabled] { cursor: not-allowed; opacity: .48; }
.diagnostics-panel button:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.diagnostics-panel .diag-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; }
.diagnostics-panel .diag-error { color: var(--ad-danger, #b42318); font-weight: 600; }
.diagnostics-panel .diag-measure { border-top: 1px solid var(--ad-line, #e1e7f0); padding-top: 12px; margin-top: 12px; }
.diagnostics-panel .diag-measure:first-of-type { border-top: 0; padding-top: 0; }
.diag-table-wrap { min-width: 0; max-width: 100%; overflow-x: auto; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; margin-top: 8px; }
.diag-table-wrap:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.diag-table { width: 100%; border-collapse: collapse; font-size: .8rem; color: var(--ad-ink, #142340); }
.diag-table th, .diag-table td { padding: 8px 10px; border-bottom: 1px solid var(--ad-line, #e1e7f0); text-align: left; vertical-align: top; }
.diag-table thead th { background: var(--ad-mist, #f0f4fb); color: var(--ad-sub, #556680); font-size: .76rem; font-weight: 600; }
.diag-table tbody tr:last-child th, .diag-table tbody tr:last-child td { border-bottom: 0; }
.diag-tag { display: inline-block; padding: 3px 8px; border: 1px solid color-mix(in srgb, var(--ad-amber, #b35210) 30%, var(--ad-paper, #ffffff)); border-radius: 6px; background: var(--ad-paper, #ffffff); color: var(--ad-amber, #b35210); font-size: .76rem; font-weight: 600; margin-left: 8px; }
@media (max-width: 630px) {
  .diagnostics-panel { padding: 16px; }
}
`;

const MEASURE_STATUS = {
  published: 'Published',
  'not-published': 'Built, not published (totals differ or are missing)',
  'publish-refused': 'Checked, but the publish step refused it',
  'build-failed': 'Build failed',
};
const FAILED = new Set(['build-failed', 'not-published', 'publish-refused']);

const when = (value) => (value ? dated(value) : 'not yet');
const shown = (value) => (value === null || value === undefined || value === '' ? 'Not available' : String(value));
const slug = (value) => String(value).replace(/[^A-Za-z0-9_-]/g, '-');

async function fetchJson(url) {
  const body = await (await request(url)).json();
  return body;
}

function RecordsTable({ title, records }) {
  return (
    <div className="diag-table-wrap" role="region" aria-label={title} tabIndex="0">
      <table className="diag-table">
        <caption className="visually-hidden">{title}</caption>
        <thead><tr>
          <th scope="col">Company</th><th scope="col">Document</th><th scope="col">Item</th>
          <th scope="col">Field</th><th scope="col">Value</th>
        </tr></thead>
        <tbody>{records.map((record, index) => (
          <tr key={`${record.run_id ?? ''}:${record.seq ?? index}`}>
            <td>{shown(record.company_code)}</td>
            <td>{shown(record.document)}</td>
            <td>{shown(record.item)}</td>
            <td>{shown(record.field)}</td>
            <td>{shown(record.value)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ExceptionsView({ report }) {
  if (!report) return null;
  return (
    <>
      <p role="status">
        {report.total_rows ?? report.rows?.length ?? 0} exception row(s)
        {report.total_items !== null && report.total_items !== undefined ? ` (${report.total_items} item(s))` : ''}
        {' '}for load {shown(report.load_id)}
        {report.measure ? `, measure ${report.measure}` : ''}.
      </p>
      {report.rows?.length > 0 && (
        <div className="diag-table-wrap" role="region" aria-label="Exception report rows" tabIndex="0">
          <table className="diag-table">
            <caption className="visually-hidden">Every row left out or bucketed, exactly once</caption>
            <thead><tr>
              <th scope="col">Company</th><th scope="col">Table</th><th scope="col">Document</th><th scope="col">Item</th>
              <th scope="col">Field</th><th scope="col">Value</th><th scope="col">Reason</th>
              <th scope="col">Amount</th><th scope="col">Currency</th>
            </tr></thead>
            <tbody>{report.rows.map((row, index) => (
              <tr key={`${row.run_id ?? ''}:${row.seq ?? index}`}>
                <td>{shown(row.company_code)}</td>
                <td>{shown(row.table_name)}</td>
                <td>{shown(row.document)}</td>
                <td>{shown(row.item)}</td>
                <td>{shown(row.field)}</td>
                <td>{shown(row.value)}</td>
                <td>{shown(row.reason)}</td>
                <td>{shown(row.amount_document)}</td>
                <td>{shown(row.currency_document)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {report.notes?.length > 0 && (
        <>
          <h4>Counts for this load (DataNotes)</h4>
          <div className="diag-table-wrap" role="region" aria-label="DataNotes counts" tabIndex="0">
            <table className="diag-table">
              <caption className="visually-hidden">Counted exceptions per load, measure, company and reason</caption>
              <thead><tr>
                <th scope="col">Measure</th><th scope="col">Company</th><th scope="col">Table</th><th scope="col">Field</th>
                <th scope="col">Reason</th><th scope="col">Outcome</th><th scope="col">Items</th>
                <th scope="col">Amount</th><th scope="col">Currency</th>
              </tr></thead>
              <tbody>{report.notes.map((note, index) => (
                <tr key={`${note.measure}:${note.company_code}:${note.table_name}:${note.field_name}:${note.reason}:${index}`}>
                  <td>{shown(note.measure)}</td>
                  <td>{shown(note.company_code)}</td>
                  <td>{shown(note.table_name)}</td>
                  <td>{shown(note.field_name)}</td>
                  <td>{shown(note.plain ?? note.reason)}</td>
                  <td>{shown(note.outcome)}</td>
                  <td>{shown(note.items)}</td>
                  <td>{shown(note.amount_document)}</td>
                  <td>{shown(note.currency_document)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

export default function DiagnosticsPanel({ onAvailability }) {
  const [summary, setSummary] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [recordsByMeasure, setRecordsByMeasure] = useState({});
  const [exceptions, setExceptions] = useState(null);
  const [downloadError, setDownloadError] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSummary(null);
    setError(null);
    fetchJson(SUMMARY_URL)
      .then((body) => {
        if (cancelled) return;
        if (!body || !Array.isArray(body.measures)) throw new Error('The diagnostics service returned an invalid summary.');
        onAvailability?.(true);
        setSummary(body);
      })
      .catch((failure) => {
        if (cancelled) return;
        // Whoever may not see record detail gets no panel and no error, like the run panel.
        if (failure.status === 401 || failure.status === 403 || failure.status === 404) {
          onAvailability?.(false);
          setHidden(true);
          return;
        }
        setError(failure);
      });
    return () => { cancelled = true; };
  }, [reload, onAvailability]);

  if (hidden) return null;

  const run = summary;
  const measures = (run?.measures ?? []).filter((m) => (m.groups?.length > 0) || FAILED.has(m.status) || (m.total ?? 0) > 0);

  async function toggleRecords(measure) {
    const current = recordsByMeasure[measure.measure];
    if (current?.open) {
      setRecordsByMeasure((state) => ({ ...state, [measure.measure]: { ...current, open: false } }));
      return;
    }
    setRecordsByMeasure((state) => ({ ...state, [measure.measure]: { open: true, loading: true, records: current?.records ?? [] } }));
    try {
      const body = await fetchJson(`${SERVICE}measureProblems(run_id=${text(run.run_id)},measure=${text(measure.measure)})`);
      setRecordsByMeasure((state) => ({ ...state, [measure.measure]: { open: true, records: body.records ?? [] } }));
    } catch (failure) {
      if (failure.status === 401 || failure.status === 403 || failure.status === 404) { setHidden(true); onAvailability?.(false); return; }
      setRecordsByMeasure((state) => ({ ...state, [measure.measure]: { open: true, records: [], error: failure } }));
    }
  }

  async function viewExceptions(measureName) {
    const key = measureName ?? 'all';
    setBusy(`view:${key}`);
    setExceptions({ key, report: null, loading: true });
    try {
      const url = measureName
        ? `${SERVICE}exceptionReport(load_id=${text(run.load_id)},measure=${text(measureName)})`
        : `${SERVICE}exceptionReport(load_id=${text(run.load_id)})`;
      const body = await fetchJson(url);
      setExceptions({ key, report: body });
    } catch (failure) {
      if (failure.status === 401 || failure.status === 403 || failure.status === 404) { setHidden(true); onAvailability?.(false); return; }
      setExceptions({ key, report: null, error: failure });
    } finally {
      setBusy('');
    }
  }

  async function download(kind, measureName) {
    setDownloadError(null);
    setBusy(`${kind}:${measureName ?? 'all'}`);
    try {
      if (kind === 'exceptions') {
        const url = measureName
          ? `${SERVICE}exceptionReportCsv(load_id=${text(run.load_id)},measure=${text(measureName)})`
          : `${SERVICE}exceptionReportCsv(load_id=${text(run.load_id)})`;
        await save(await request(url), `jod_exception-report-${run.load_id}-${measureName ?? 'all'}.csv`);
      } else {
        await save(await request(`${SERVICE}runLogCsv(run_id=${text(run.run_id)})`), `jod_run-log-${run.run_id}.csv`);
      }
    } catch (failure) {
      if (failure.status === 401 || failure.status === 403 || failure.status === 404) { setHidden(true); onAvailability?.(false); return; }
      setDownloadError(failure);
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <style>{styles}</style>
      <section className="diagnostics-panel" aria-label="Run diagnostics and exceptions">
        <p className="diag-eyebrow">DIAGNOSTICS · RECORD DETAIL</p>
        <h2>Run problems and exceptions</h2>
        <p>
          What a build left out or could not value, in plain words: the reason, how to fix it, how many
          rows, and the first records. Your companies only; the full exception report and run log can
          be downloaded as CSV.
        </p>
        {error && (
          <p role="alert" className="diag-error">
            Diagnostics could not be read: {noStop(error.message)}.{' '}
            <button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button>
          </p>
        )}
        {!summary && !error && <p role="status">Loading run diagnostics…</p>}
        {downloadError && <p role="alert" className="diag-error">Download failed: {downloadError.message}</p>}
        {summary && !run.run_id && <p role="status">No run has been started yet, so there are no run problems to show.</p>}
        {summary && run.run_id && (
          <>
            <p>
              Latest run started {when(run.started_at)} ({shown(run.status)}), load {shown(run.load_id)}.
            </p>
            <div className="diag-actions">
              <button type="button" disabled={busy !== ''} onClick={() => download('run-log')}>Download run log</button>
              <button type="button" disabled={busy !== '' || !run.load_id} onClick={() => viewExceptions(null)}>View all exceptions for this load</button>
              <button type="button" disabled={busy !== '' || !run.load_id} onClick={() => download('exceptions', null)}>Download exception report for this load</button>
            </div>
            {measures.length === 0 && <p role="status">No problems were recorded for the latest run.</p>}
            {measures.map((measure) => {
              const recordsState = recordsByMeasure[measure.measure];
              const group = measure.groups?.[0];
              return (
                <article className="diag-measure" key={measure.measure} aria-label={`Diagnostics for ${measure.measure}`}>
                  <h3>
                    {measure.measure}
                    {measure.status && <span className="diag-tag">{MEASURE_STATUS[measure.status] ?? measure.status}</span>}
                  </h3>
                  {measure.groups?.length > 0 ? measure.groups.map((g) => (
                    <div key={`${g.code}:${g.outcome}`}>
                      <p className="diag-plain">{g.plain}</p>
                      <p><strong>To fix:</strong> {g.fix}</p>
                      <p>Owner: {shown(g.owner)} · Count: {g.count} row(s) · Outcome: {shown(g.outcome)}</p>
                    </div>
                  )) : (
                    <>
                      {group && <p className="diag-plain">{group.plain}</p>}
                      {measure.problem && <p>{measure.problem}</p>}
                      <p>Count: {measure.total ?? 0} row(s)</p>
                    </>
                  )}
                  <div className="diag-actions">
                    <button
                      type="button"
                      aria-expanded={recordsState?.open === true}
                      aria-controls={`diag-records-${slug(measure.measure)}`}
                      onClick={() => toggleRecords(measure)}
                    >
                      {recordsState?.open ? `Hide first 20 records for ${measure.measure}` : `Show first 20 records for ${measure.measure}`}
                    </button>
                    <button
                      type="button"
                      aria-label={`View exceptions for ${measure.measure}`}
                      disabled={!run.load_id || busy !== ''}
                      onClick={() => viewExceptions(measure.measure)}
                    >
                      View exceptions
                    </button>
                    <button
                      type="button"
                      aria-label={`Download exception report for ${measure.measure}`}
                      disabled={!run.load_id || busy !== ''}
                      onClick={() => download('exceptions', measure.measure)}
                    >
                      Download exception report
                    </button>
                  </div>
                  {recordsState?.open && recordsState?.loading && <p role="status">Loading records…</p>}
                  {recordsState?.open && recordsState?.error && (
                    <p role="alert" className="diag-error">Records could not be read: {recordsState.error.message}</p>
                  )}
                  {recordsState?.open && !recordsState?.loading && !recordsState?.error && (
                    <div id={`diag-records-${slug(measure.measure)}`}>
                      {(recordsState.records ?? []).length === 0
                        ? <p role="status">No records in your companies for this measure.</p>
                        : <RecordsTable title={`First 20 records for ${measure.measure}`} records={recordsState.records} />}
                    </div>
                  )}
                </article>
              );
            })}
            {exceptions?.loading && <p role="status">Loading exception report…</p>}
            {exceptions?.error && <p role="alert" className="diag-error">Exception report could not be read: {exceptions.error.message}</p>}
            {exceptions?.report && (
              <div aria-label="Exception report">
                <h3>Exception report{exceptions.key !== 'all' ? ` for ${exceptions.key}` : ''}</h3>
                <ExceptionsView report={exceptions.report} />
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
