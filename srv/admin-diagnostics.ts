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
 * A stored problem summary (F2 `problemSummary`: "code: n row(s) in companies A, B") rewritten for
 * the caller: only companies the caller holds are named, and the count is recomputed from the
 * caller's own RunProblems rows, never kept from the stored (unscoped) text. Any other stored text
 * is free text - a bare error can name a company and a document, e.g. "No configured fiscal period
 * for S002 4500000003/10" - and company scope on the records does not sanitise it, so it is dropped
 * rather than returned. A caller never gets another company's code, document or count.
 */
function scopedProblem(value: unknown, scoped: string[], rows: any[]): string | null {
  const match = /^([A-Za-z0-9_]+): (\d+) row\(s\)(?: in companies ([\s\S]*))?$/.exec(textOf(value));
  if (!match) return null;
  const code = match[1];
  const allowed = new Set(scoped);
  const named = match[3] === undefined ? [] : match[3].split(',').map((entry) => entry.trim()).filter((entry) => allowed.has(entry));
  if (match[3] !== undefined && !named.length) return null;
  const count = rows.reduce((sum, row) => (String(row.code ?? '') === code ? sum + (Number(row.count ?? 1) || 0) : sum), 0);
  if (!count) return null;
  return `${code}: ${count} row(s)${named.length ? ` in companies ${named.join(', ')}` : ''}`;
}

// A company code as a whole word: not part of a longer number or word (a document number never
// loses digits to this).
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function withoutOtherCompanies(value: unknown, hidden: string[]): string {
  let text = textOf(value);
  for (const code of hidden) {
    if (!code) continue;
    text = text.replace(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(code)}(?![A-Za-z0-9])`, 'g'), '[other company]');
  }
  return text;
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
      problem: scopedProblem(m.problem, scoped, rowsByMeasure.get(m.measure) ?? []), total: 0, groups: [],
    });
  }
  for (const [measure] of rowsByMeasure) {
    if (!byMeasure.has(measure)) byMeasure.set(measure, { measure, status: null, problem: null, total: 0, groups: [] });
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
  // The run's stored summary and each measure's are narrowed to the caller's companies and
  // recounted from the caller's own rows; every other free text cell (a slice label, a load note)
  // has any other known company code replaced.
  const runRow = { ...run, problem: scopedProblem(run.problem, scoped, problems) };
  const measureRows = runMeasures.map((row: any) => ({
    ...row, problem: scopedProblem(row.problem, scoped, problems.filter((p) => p.measure === row.measure)),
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
      rows: cellsOf(loadLog, ['load_id', 'table_name', 'started_at', 'finished_at', 'seconds', 'slices', 'retries',
        'source_rows', 'loaded_rows', 'trimmed_rows', 'status', 'note', 'complete']),
    },
    {
      title: 'LoadProgress',
      columns: [['load_id', 'text'], ['seq', 'text'], ['table_name', 'text'], ['slice_label', 'text'],
        ['loaded_rows', 'text'], ['seconds', 'text'], ['rss_mb', 'text'], ['finished_at', 'text']],
      rows: cellsOf(loadProgress, ['load_id', 'seq', 'table_name', 'slice_label', 'loaded_rows', 'seconds', 'rss_mb', 'finished_at']),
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
  // Company scope for the metadata free text: no cell may name a company the caller does not
  // hold. Record sections are already company-scoped, so their business values are left intact.
  const freeText = new Set(['problem', 'note', 'slice_label']);
  for (const section of sections) {
    section.rows = section.rows.map((row) => Object.fromEntries(Object.entries(row)
      .map(([name, value]) => [name, freeText.has(name) ? withoutOtherCompanies(value, hidden) : value])));
  }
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
