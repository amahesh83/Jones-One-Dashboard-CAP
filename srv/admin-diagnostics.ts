// Record-level run diagnostics (F8, docs/blank-source-values.md §10 items 3-5, §11.2 F8, §12 D5/D6):
// the Data Feeds diagnostics panel, the per-load exception report and the run-log download.
//
// Every handler starts with the runtime D5 gate: the caller's app role (srv/access.ts `roleOf`, read
// from the access table on every request) must be in the `diagnostics.record_detail_roles` setting
// (default technical and admin; a super admin holds the admin role by construction, see access.ts
// `isSuperAdmin`, so "super admins may see this" needs no second check). Not allowed is 403 before
// any record is read. The service's own @requires DASH_Viewer is only the sign-in floor (401 when
// anonymous). Company scope is server-side on every record query: the caller's held companies
// (super admins also hold every live company), narrowed by the optional `companies` choice through
// the same `chosenCompanies` rule as the measure screens. Records with no company are never shown:
// a query is never unscoped. Hiding the panel on the screen is cosmetic only.
//
// The exception report is complete (§12): every LIST/BUCKET RunProblems row of the latest run per
// measure on the load appears exactly once (row identity is run_id + seq, assigned by the F2 writer),
// so a rebuild (a new run on the same load) replaces the earlier run's rows instead of doubling them.
// There is no 5,000-row cap here, unlike the measure exports. Downloads are audited with action
// 'export' (db/audit.cds action is String(6), so 'download' cannot be used and the schema is not
// changed) before the file is returned; if the audit write fails, no file leaves (srv/export.ts rule).
import { Readable } from 'node:stream';
import cds from '@sap/cds';
import { heldCompanies, liveCompanies, roleOf } from './access.ts';
import { settingValue } from './admin-settings.ts';
import { recordExport } from './audit.ts';
import { noStore } from './export.ts';
import { toCsv, type Kind } from './files.ts';
import { problemDef, PROBLEM_CATALOGUE } from './run-problems.ts';
import { chosenCompanies, refuse } from './scope.ts';

const FIRST_RECORDS = 20;
const CSV_TYPE = 'text/csv; charset=utf-8';

const textOf = (value: unknown): string => (value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value));
const timeOf = (value: unknown): number => {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''));
  return Number.isFinite(time) ? time : 0;
};
const safeName = (value: string): string => value.replace(/[^A-Za-z0-9._-]/g, '-') || 'all';

/** The D5 gate, run before any record read on every handler. */
async function requireDetailAccess(db: any, user_id: string): Promise<void> {
  const role = await roleOf(db, user_id);
  if (!role) refuse(403, 'Record-level run diagnostics are not available for your role');
  const allowed = (await settingValue(db, 'diagnostics.record_detail_roles')) as string[];
  if (!allowed.includes(role as string)) refuse(403, 'Record-level run diagnostics are not available for your role');
}

/** The caller's companies: held set, narrowed by an explicit choice when one is given. Never unscoped. */
async function scopedCompanies(db: any, user_id: string, choice: unknown): Promise<string[]> {
  if (choice === undefined || choice === null || choice === '') {
    const held = await heldCompanies(db, user_id);
    if (!held.length) refuse(403, 'No company access');
    return held;
  }
  return chosenCompanies(db, user_id, choice);
}

const catalogueOf = (code: string) => problemDef(code) ?? PROBLEM_CATALOGUE.unclassified_fallback;

/**
 * A problem summary built only from the caller's own RunProblems rows: per code, the true count and
 * the companies those rows actually carry. Stored problem text is never echoed, even in part, and
 * is never parsed for a company name: a bare error can name a company and a document ("No
 * configured fiscal period for S002 4500000003/10") and stale text can name a company its rows do
 * not back, so the rows are the only source. A caller never gets another company's code, document
 * or count.
 */
function scopedProblem(rows: any[]): string | null {
  const byCode = new Map<string, { count: number; companies: Set<string> }>();
  for (const row of rows) {
    const code = String(row.code ?? '');
    if (!code) continue;
    const entry = byCode.get(code) ?? { count: 0, companies: new Set<string>() };
    entry.count += Number(row.count ?? 1) || 0;
    if (row.company_code) entry.companies.add(String(row.company_code));
    byCode.set(code, entry);
  }
  const lines = [...byCode.entries()]
    .filter(([, entry]) => entry.count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, entry]) => `${code}: ${entry.count} row(s)`
      + (entry.companies.size ? ` in companies ${[...entry.companies].sort().join(', ')}` : ''));
  return lines.length ? lines.join('; ') : null;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** True when `code` appears as a whole token: not part of a longer word or number. */
const names = (text: string, code: string): boolean =>
  !!code && new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(code)}(?![A-Za-z0-9])`).test(text);

// A planner slice label is "KEY value" pairs: byKeys "BUKRS 1000 BELNR 010000", byList
// "BUKRS 1000, DPCNR 9876543210" or "EBELN 4500000003..4500000009", windows
// "BUDAT 20250101..20250131", and "whole table" (load/plan.ts; stored at load/loader.ts:179).
// Values are real document, PO and chain numbers, so a restricted caller keeps a label only when
// the company it starts with is one they hold (the keys after it were read from that company's
// rows) or it carries no values at all. Anything else is replaced: never shown, not even in part.
const OTHER_COMPANY = '[other company]';
const UNATTRIBUTED = '[not attributed]';
function sliceLabelFor(value: unknown, scoped: string[], hidden: string[]): string {
  const label = textOf(value);
  if (!label || !hidden.length || label === 'whole table') return label;
  const named = /^BUKRS ([A-Za-z0-9]+)(?:[, ]|$)/.exec(label);
  if (!named) return UNATTRIBUTED;
  if (!scoped.includes(named[1])) return OTHER_COMPANY;
  if (hidden.some((code) => names(label, code))) return OTHER_COMPANY;
  return label;
}

// A digit run this long is a document, PO, chain or amount, not a count: never shown unattributed.
const DOCUMENT_LIKE = /\d{5,}/;
/**
 * A load note for a restricted caller. It is dropped when it names a company they do not hold: the
 * same line can carry that company's documents ("Malformed synthetic row: S002,4500000003"). It is
 * kept when it is attributed to a company they do hold (the loader's error names the slice's
 * company). A note with document-like numbers and no company at all is dropped too.
 */
function noteFor(value: unknown, scoped: string[], hidden: string[]): string {
  const note = textOf(value);
  if (!note || !hidden.length) return note;
  if (hidden.some((code) => names(note, code))) return '';
  if (!scoped.some((code) => names(note, code)) && DOCUMENT_LIKE.test(note)) return '';
  return note;
}

/**
 * Every company code this run or load is known by, minus the caller's: the live companies, the
 * load's T001 master rows and the codes on its problem and note records (read for this set only,
 * never returned). Free text in the run log cannot then name a company the caller does not hold.
 */
async function otherCompanyCodes(db: any, scoped: string[], run_id: string, load_id: string | null): Promise<string[]> {
  const { SELECT } = (cds as any).ql;
  const known = new Set<string>(await liveCompanies(db));
  const add = (rows: any[], column: string) => {
    for (const row of rows) if (row[column]) known.add(String(row[column]).trim());
  };
  if (load_id) add(await db.run(SELECT.from('jod.raw.T001').columns('BUKRS').where({ load_id })), 'BUKRS');
  add(await db.run(SELECT.from('jod.load.RunProblems').columns('company_code').where({ run_id })), 'company_code');
  if (load_id) add(await db.run(SELECT.from('jod.core.DataNotes').columns('company_code').where({ load_id })), 'company_code');
  return [...known].filter((code) => code && !scoped.includes(code)).sort();
}

function problemRecord(row: any): Record<string, unknown> {
  return {
    run_id: row.run_id ?? null,
    seq: row.seq ?? null,
    measure: row.measure ?? null,
    code: row.code ?? null,
    outcome: row.outcome ?? null,
    company_code: row.company_code ?? null,
    table_name: row.table_name ?? null,
    document: row.document ?? null,
    item: row.item ?? null,
    field: row.field_name ?? null,
    value: row.value ?? null,
    amount_document: row.amount_document === null || row.amount_document === undefined ? null : String(row.amount_document),
    currency_document: row.currency_document ?? null,
    count: row.count ?? null,
  };
}

/** Records grouped by code and outcome, in first-seen (seq) order, each with its true count. */
function problemGroups(rows: any[], withRecords: boolean) {
  const groups = new Map<string, any>();
  for (const row of rows) {
    const key = `${row.code ?? ''}\0${row.outcome ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      const def = catalogueOf(String(row.code ?? ''));
      group = {
        code: row.code ?? null, plain: def.plain, fix: def.fix, owner: def.owner,
        outcome: row.outcome ?? null, count: 0, records: [] as Record<string, unknown>[],
      };
      groups.set(key, group);
    }
    group.count += Number(row.count ?? 1) || 0;
    if (withRecords && group.records.length < FIRST_RECORDS) group.records.push(problemRecord(row));
  }
  return [...groups.values()];
}

async function latestRunDiagnostics(db: any, scoped: string[]) {
  const { SELECT } = (cds as any).ql;
  const [run] = await db.run(SELECT.from('jod.load.Runs').orderBy('started_at desc').limit(1));
  if (!run) return { run_id: null, load_id: null, status: null, started_at: null, finished_at: null, measures: [] };
  const problems: any[] = await db.run(
    SELECT.from('jod.load.RunProblems').where({ run_id: run.run_id, company_code: { in: scoped } }).orderBy('seq'));
  const measures: any[] = await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id: run.run_id }));
  const rowsByMeasure = new Map<string, any[]>();
  for (const row of problems) {
    if (!row.measure) continue;
    const list = rowsByMeasure.get(row.measure) ?? [];
    list.push(row);
    rowsByMeasure.set(row.measure, list);
  }
  const byMeasure = new Map<string, any>();
  for (const m of measures) {
    byMeasure.set(m.measure, {
      measure: m.measure, status: m.status ?? null,
      problem: scopedProblem(rowsByMeasure.get(m.measure) ?? []), total: 0, groups: [],
    });
  }
  for (const [measure] of rowsByMeasure) {
    if (!byMeasure.has(measure)) byMeasure.set(measure, { measure, status: null, problem: scopedProblem(rowsByMeasure.get(measure) ?? []), total: 0, groups: [] });
  }
  const out = [...byMeasure.values()].sort((a, b) => String(a.measure).localeCompare(String(b.measure)));
  for (const entry of out) {
    const rows = rowsByMeasure.get(entry.measure) ?? [];
    entry.total = rows.reduce((sum, row) => sum + (Number(row.count ?? 1) || 0), 0);
    entry.groups = problemGroups(rows, false);
  }
  return {
    run_id: run.run_id, load_id: run.load_id ?? null, status: run.status ?? null,
    started_at: run.started_at ?? null, finished_at: run.finished_at ?? null, measures: out,
  };
}

async function measureProblemsData(db: any, data: any, scoped: string[]) {
  const run_id = typeof data?.run_id === 'string' ? data.run_id : '';
  const measure = typeof data?.measure === 'string' ? data.measure : '';
  if (!run_id || !measure) refuse(400, 'run_id and measure are required');
  const { SELECT } = (cds as any).ql;
  const rows: any[] = await db.run(SELECT.from('jod.load.RunProblems')
    .where({ run_id, measure, company_code: { in: scoped } }).orderBy('seq'));
  return {
    run_id,
    measure,
    total: rows.reduce((sum, row) => sum + (Number(row.count ?? 1) || 0), 0),
    groups: problemGroups(rows, true),
    records: rows.slice(0, FIRST_RECORDS).map(problemRecord),
  };
}

/**
 * The exception report data: the latest run per measure on the load (a run counts for a measure when
 * its RunMeasures row says it built that measure; without one, the runs that recorded problems for
 * it), its LIST/BUCKET records scoped to the caller's companies, and the load's DataNotes counts.
 */
async function exceptionReportData(db: any, data: any, scoped: string[]) {
  const load_id = typeof data?.load_id === 'string' ? data.load_id : '';
  if (!load_id) refuse(400, 'load_id is required');
  const measure = typeof data?.measure === 'string' && data.measure ? data.measure : null;
  const { SELECT } = (cds as any).ql;
  const runs: any[] = await db.run(SELECT.from('jod.load.Runs')
    .columns('run_id', 'started_at', 'finished_at').where({ load_id }));
  const latestFirst = [...runs].sort((a, b) =>
    (timeOf(b.finished_at ?? b.started_at) - timeOf(a.finished_at ?? a.started_at))
    || (timeOf(b.started_at) - timeOf(a.started_at))
    || String(b.run_id).localeCompare(String(a.run_id)));
  const runIds = runs.map((r) => r.run_id);
  const problems: any[] = runIds.length ? await db.run(SELECT.from('jod.load.RunProblems').where({
    run_id: { in: runIds }, company_code: { in: scoped }, outcome: { in: ['LIST', 'BUCKET'] },
    ...(measure ? { measure } : {}),
  }).orderBy('seq')) : [];
  const attempted: any[] = runIds.length ? await db.run(SELECT.from('jod.load.RunMeasures')
    .columns('run_id', 'measure').where({ run_id: { in: runIds } })) : [];
  const attemptedKey = new Set(attempted.map((r) => `${r.run_id}\0${r.measure}`));

  const measures = [...new Set(problems.map((r) => r.measure).filter(Boolean))].sort();
  if (measure && !measures.includes(measure)) measures.push(measure);
  const chosen = new Map<string, string | null>();
  for (const name of measures) {
    const withAttempts = latestFirst.filter((r) => attemptedKey.has(`${r.run_id}\0${name}`));
    const withProblems = latestFirst.filter((r) => problems.some((p) => p.run_id === r.run_id && p.measure === name));
    const candidates = withAttempts.length ? withAttempts : withProblems;
    chosen.set(name, candidates[0]?.run_id ?? latestFirst[0]?.run_id ?? null);
  }
  const rows = problems
    .filter((p) => p.measure && chosen.get(p.measure) === p.run_id)
    .sort((a, b) => String(a.measure).localeCompare(String(b.measure)) || (Number(a.seq) || 0) - (Number(b.seq) || 0))
    .map((p) => ({
      run_id: p.run_id, seq: p.seq ?? null, measure: p.measure, code: p.code ?? null,
      reason: catalogueOf(String(p.code ?? '')).plain, outcome: p.outcome ?? null,
      company_code: p.company_code ?? null, table_name: p.table_name ?? null,
      document: p.document ?? null, item: p.item ?? null, field: p.field_name ?? null,
      value: p.value ?? null, count: p.count ?? null,
      amount_document: p.amount_document === null || p.amount_document === undefined ? null : String(p.amount_document),
      currency_document: p.currency_document ?? null,
    }));
  const noteWhere: Record<string, unknown> = { load_id, company_code: { in: scoped } };
  if (measure) noteWhere.measure = measure;
  const notesRaw: any[] = await db.run(SELECT.from('jod.core.DataNotes').where(noteWhere)
    .orderBy('measure', 'company_code', 'table_name', 'field_name', 'reason', 'outcome', 'currency_document'));
  const notes = notesRaw.map((n) => ({
    measure: n.measure ?? null, company_code: n.company_code ?? null, table_name: n.table_name ?? null,
    field_name: n.field_name ?? null, reason: n.reason ?? null,
    plain: catalogueOf(String(n.reason ?? '')).plain, outcome: n.outcome ?? null,
    currency_document: n.currency_document ?? null, items: n.items ?? null,
    amount_document: n.amount_document === null || n.amount_document === undefined ? null : String(n.amount_document),
  }));
  return {
    load_id,
    measure,
    run_ids: [...new Set([...chosen.values()].filter(Boolean))].sort(),
    total_rows: rows.length,
    total_items: rows.reduce((sum, r) => sum + (Number(r.count ?? 1) || 0), 0),
    rows,
    notes,
    scoped,
  };
}

const cellsOf = (rows: any[], names: string[]): Record<string, string>[] =>
  rows.map((row) => Object.fromEntries(names.map((name) => [name, textOf(row[name])])));

async function exceptionReportCsvData(db: any, user: any, data: any) {
  await requireDetailAccess(db, user.id);
  const scoped = await scopedCompanies(db, user.id, data?.companies);
  const report = await exceptionReportData(db, data, scoped);
  const columns: Array<[string, Kind]> = [
    ['measure', 'text'], ['run_id', 'text'], ['seq', 'text'], ['code', 'text'], ['reason', 'text'],
    ['outcome', 'text'], ['company_code', 'text'], ['table_name', 'text'], ['document', 'text'],
    ['item', 'text'], ['field', 'text'], ['value', 'text'], ['count', 'text'],
    ['amount_document', 'amount'], ['currency_document', 'text'],
  ];
  const file = toCsv({
    columns,
    rows: cellsOf(report.rows, columns.map(([name]) => name)),
    about: [
      ['product', 'Jones One Dashboard'],
      ['file', 'Exception report'],
      ['load_id', report.load_id],
      ['measure', report.measure ?? 'all'],
      ['companies', scoped.join(' ')],
      ['runs', report.run_ids.join(' ') || 'none'],
      ['row_count', String(report.rows.length)],
      ['exported_at', new Date().toISOString()],
      ['exported_by', user.id],
    ],
  });
  // Audited before the file leaves: if this fails the request fails and no file is sent. The
  // subject names the runs the report drew from (the latest run per measure) and the measure.
  const runPart = report.run_ids.join('+') || 'none';
  await recordExport(db, user.id, `exception-report:${runPart}:${report.measure ?? 'all'}`,
    { load_id: report.load_id, measure: report.measure, companies: scoped.join(','), format: 'csv', runs: report.run_ids }, report.rows.length, 0);
  noStore();
  return {
    value: Readable.from([file]),
    $mediaContentType: CSV_TYPE,
    $mediaContentDispositionFilename: `jod_exception-report-${safeName(report.load_id)}-${safeName(report.measure ?? 'all')}.csv`,
    $mediaContentDispositionType: 'attachment',
  };
}

/**
 * One CSV with a section per table (Runs, RunMeasures, LoadLog, LoadProgress, RunProblems,
 * DataNotes). Chosen over a zip: a single file the owner can open, grep and diff, with each section
 * written by the same toCsv writer as every other download (formula guard and BOM included); the
 * metadata sections are run-scoped, the record sections (RunProblems, DataNotes) company-scoped.
 */
async function runLogCsvData(db: any, user: any, data: any) {
  await requireDetailAccess(db, user.id);
  const scoped = await scopedCompanies(db, user.id, data?.companies);
  const run_id = typeof data?.run_id === 'string' ? data.run_id : '';
  if (!run_id) refuse(400, 'run_id is required');
  const { SELECT } = (cds as any).ql;
  const [run] = await db.run(SELECT.from('jod.load.Runs').where({ run_id }));
  if (!run) refuse(404, 'No such run', 'UnknownRun');
  const load_id: string | null = run.load_id ?? null;
  const runMeasures: any[] = await db.run(SELECT.from('jod.load.RunMeasures').where({ run_id }).orderBy('measure'));
  const loadLog: any[] = load_id ? await db.run(SELECT.from('jod.load.LoadLog').where({ load_id }).orderBy('table_name')) : [];
  const loadProgress: any[] = load_id ? await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id }).orderBy('seq')) : [];
  const problems: any[] = await db.run(SELECT.from('jod.load.RunProblems')
    .where({ run_id, company_code: { in: scoped } }).orderBy('seq'));
  const notes: any[] = load_id ? await db.run(SELECT.from('jod.core.DataNotes')
    .where({ load_id, company_code: { in: scoped } })
    .orderBy('measure', 'company_code', 'table_name', 'field_name', 'reason', 'outcome', 'currency_document')) : [];
  const hidden = await otherCompanyCodes(db, scoped, run_id, load_id);
  // The run's summary and each measure's are built only from the caller's own rows; the metadata
  // free text (a slice label, a load note) is kept only where it can be attributed to a held
  // company. Stored text is never echoed for a problem, and never for a label or note that names
  // another company or carries document numbers that cannot be attributed to a held one.
  const runRow = { ...run, problem: scopedProblem(problems) };
  const measureRows = runMeasures.map((row: any) => ({
    ...row, problem: scopedProblem(problems.filter((p) => p.measure === row.measure)),
  }));

  const problemRows: any[] = problems.map((p) => ({
    ...problemRecord(p), reason: catalogueOf(String(p.code ?? '')).plain, created_at: textOf(p.created_at),
  }));
  const noteRows = notes.map((n) => ({
    ...n, plain: catalogueOf(String(n.reason ?? '')).plain,
    amount_document: n.amount_document === null || n.amount_document === undefined ? '' : String(n.amount_document),
    items: textOf(n.items),
  }));
  const sections: Array<{ title: string; columns: Array<[string, Kind]>; rows: Record<string, string>[] }> = [
    {
      title: 'Runs',
      columns: [['run_id', 'text'], ['started_at', 'text'], ['finished_at', 'text'], ['requested_by', 'text'],
        ['year', 'text'], ['status', 'text'], ['load_id', 'text'], ['problem', 'text']],
      rows: cellsOf([runRow], ['run_id', 'started_at', 'finished_at', 'requested_by', 'year', 'status', 'load_id', 'problem']),
    },
    {
      title: 'RunMeasures',
      columns: [['run_id', 'text'], ['measure', 'text'], ['status', 'text'], ['version', 'text'], ['problem', 'text'],
        ['seconds', 'text'], ['rss_mb', 'text'], ['peak_rss_mb', 'text']],
      rows: cellsOf(measureRows, ['run_id', 'measure', 'status', 'version', 'problem', 'seconds', 'rss_mb', 'peak_rss_mb']),
    },
    {
      title: 'LoadLog',
      columns: [['load_id', 'text'], ['table_name', 'text'], ['started_at', 'text'], ['finished_at', 'text'],
        ['seconds', 'text'], ['slices', 'text'], ['retries', 'text'], ['source_rows', 'text'], ['loaded_rows', 'text'],
        ['trimmed_rows', 'text'], ['status', 'text'], ['note', 'text'], ['complete', 'text']],
      rows: cellsOf(loadLog.map((row: any) => ({ ...row, note: noteFor(row.note, scoped, hidden) })),
        ['load_id', 'table_name', 'started_at', 'finished_at', 'seconds', 'slices', 'retries',
          'source_rows', 'loaded_rows', 'trimmed_rows', 'status', 'note', 'complete']),
    },
    {
      title: 'LoadProgress',
      columns: [['load_id', 'text'], ['seq', 'text'], ['table_name', 'text'], ['slice_label', 'text'],
        ['loaded_rows', 'text'], ['seconds', 'text'], ['rss_mb', 'text'], ['finished_at', 'text']],
      rows: cellsOf(loadProgress.map((row: any) => ({ ...row, slice_label: sliceLabelFor(row.slice_label, scoped, hidden) })),
        ['load_id', 'seq', 'table_name', 'slice_label', 'loaded_rows', 'seconds', 'rss_mb', 'finished_at']),
    },
    {
      title: 'RunProblems',
      columns: [['run_id', 'text'], ['seq', 'text'], ['measure', 'text'], ['step', 'text'], ['code', 'text'],
        ['reason', 'text'], ['outcome', 'text'], ['company_code', 'text'], ['table_name', 'text'], ['document', 'text'],
        ['item', 'text'], ['field', 'text'], ['value', 'text'], ['amount_document', 'amount'], ['currency_document', 'text'],
        ['count', 'text'], ['created_at', 'text']],
      rows: (() => {
        const names = ['run_id', 'seq', 'measure', 'step', 'code', 'reason', 'outcome', 'company_code', 'table_name',
          'document', 'item', 'field', 'value', 'amount_document', 'currency_document', 'count', 'created_at'];
        return problems.map((p, i) => {
          const row = problemRows[i];
          return Object.fromEntries(names.map((name) => [name, name === 'step' ? textOf(p.step) : textOf(row[name])]));
        });
      })(),
    },
    {
      title: 'DataNotes',
      columns: [['load_id', 'text'], ['measure', 'text'], ['company_code', 'text'], ['table_name', 'text'],
        ['field_name', 'text'], ['reason', 'text'], ['plain', 'text'], ['outcome', 'text'],
        ['currency_document', 'text'], ['items', 'text'], ['amount_document', 'amount']],
      rows: cellsOf(noteRows, ['load_id', 'measure', 'company_code', 'table_name', 'field_name', 'reason', 'plain',
        'outcome', 'currency_document', 'items', 'amount_document']),
    },
  ];
  const knownRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
  const about: Array<[string, string]> = [
    ['product', 'Jones One Dashboard'],
    ['file', 'Run log'],
    ['run_id', run_id],
    ['load_id', load_id ?? 'none'],
    ['companies', scoped.join(' ')],
    ['row_count', String(knownRows)],
    ['exported_at', new Date().toISOString()],
    ['exported_by', user.id],
  ];
  // One CSV: the first section carries the "# name,value" notes through toCsv; every section is
  // written by toCsv itself (formula guard, quoting), then joined under its "# Section" header.
  const parts = sections.map((section, index) => {
    let text = toCsv({ columns: section.columns, rows: section.rows, about: index === 0 ? about : [] })
      .toString('utf8').replace(/^\uFEFF/, '');
    if (index > 0) text = text.replace(/^\r\n/, '');
    return `# Section: ${section.title}\r\n${text.replace(/\r\n$/, '')}`;
  });
  const file = Buffer.from(`\uFEFF${parts.join('\r\n')}\r\n`, 'utf8');
  // Audited before the file leaves: if this fails the request fails and no file is sent.
  await recordExport(db, user.id, `run-log:${run_id}`,
    { run_id, load_id, companies: scoped.join(','), format: 'csv' }, knownRows, 0);
  noStore();
  return {
    value: Readable.from([file]),
    $mediaContentType: CSV_TYPE,
    $mediaContentDispositionFilename: `jod_run-log-${safeName(run_id)}.csv`,
    $mediaContentDispositionType: 'attachment',
  };
}

export default class DiagnosticsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    const db = (cds as any).db;
    const gated = async (req: any, work: (scoped: string[]) => Promise<any>) => {
      await requireDetailAccess(db, req.user.id);
      const scoped = await scopedCompanies(db, req.user.id, req.data?.companies);
      return work(scoped);
    };
    (this as any).on('diagnosticsSummary', (req: any) => gated(req, (scoped) => latestRunDiagnostics(db, scoped)));
    (this as any).on('measureProblems', (req: any) => gated(req, (scoped) => measureProblemsData(db, req.data, scoped)));
    (this as any).on('exceptionReport', async (req: any) => {
      await requireDetailAccess(db, req.user.id);
      const scoped = await scopedCompanies(db, req.user.id, req.data?.companies);
      const { scoped: _scoped, ...report } = await exceptionReportData(db, req.data, scoped);
      return report;
    });
    (this as any).on('exceptionReportCsv', (req: any) => exceptionReportCsvData(db, req.user, req.data));
    (this as any).on('runLogCsv', (req: any) => runLogCsvData(db, req.user, req.data));
    return super.init();
  }
}
