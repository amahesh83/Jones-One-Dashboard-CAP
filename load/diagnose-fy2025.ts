// App-side read-only FY2025 comparison diagnostic (owner instruction on #58, comment 7790520770;
// runbook docs/runbooks/fy2025-reconciliation-diagnostics.md, "App-side read-only diagnostic").
//
// PREPARED, NOT AUTHORIZED: preparing and synthetically verifying this file authorizes no live run.
// A live run needs Mahesh's explicit authorization of this exact plan (see the runbook).
//
// Hard constraints, by construction:
// - Standalone entry (the load/task.ts precedent: this folder is where one-off process entries live,
//   and the deployed droplet runs `node load/<entry>.ts`). It loads only the `db` model and connects
//   with `cds.connect.to('db')` from the existing runtime configuration/binding. It never imports or
//   bootstraps srv/server.ts, registers no web endpoint, and reads no credential itself.
// - SELECT only. Nothing here writes to RAW/CORE/MART or anywhere else, calls Run Now, or publishes.
// - One company, one year, one failing Received group at a time; queries run one at a time, each with
//   a short timeout. Keys and amounts are read only inside this process (joins, anti-joins, sums);
//   the output carries group keys, counts and booleans only -- never a document key or an amount.
// - Identity is exact: --run must resolve to exactly one Runs row and its load to exactly one Loads
//   row. There is no fallback to "latest" anywhere. Absence is never read as zero.
// - It runs no build: the app canonical ledger count is reported `unavailable`, never derived here.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { selectCount, selectRows } from './sql.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, type Decimal } from '../srv/measures/decimal.ts';
import { addTo } from '../srv/group.ts';

const CATEGORY_NAME: Record<string, string> = { F: 'PO', K: 'CONTRACT', L: 'SCHEDULING_AGREEMENT', A: 'RFQ' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO: Decimal = { coefficient: 0n, scale: 0 };

export type Section = 'q3' | 'q2' | 'q4' | 'q5';
export type ExitCode = 0 | 1 | 2 | 3; // 0 PASS, 1 MISMATCH, 2 BLOCKED, 3 identity error

export interface DiagnosticArgs {
  runId: string; company: string; year?: string; period: string; basis: 'DOCUMENT' | 'LOCAL';
  currency: string; categoryCode: string; timeoutMs: number; sections: Section[]; out?: string;
}

const usage = 'Usage: node load/diagnose-fy2025.ts --run <uuid> --company <code> [--year YYYY] [--period YYYY-MM] [--basis DOCUMENT|LOCAL] [--currency CCC] [--category F] [--timeout-ms N] [--sections q3,q2,q4,q5] [--out file]';

export class IdentityError extends Error { code = 3 as ExitCode }
export class BlockedError extends Error {
  code = 2 as ExitCode;
  step: string;
  constructor(step: string, message: string) { super(message); this.step = step; }
}

/** Parses and validates the CLI flags. Values are never echoed in error text. */
export function parseArgs(argv: string[]): DiagnosticArgs {
  const take = (flag: string): string | undefined => {
    const at = argv.indexOf(flag);
    if (at < 0) return undefined;
    const value = argv[at + 1];
    if (value === undefined || value.startsWith('--')) throw new IdentityError(`${flag} needs a value. ${usage}`);
    return value;
  };
  const known = new Set(['--run', '--company', '--year', '--period', '--basis', '--currency', '--category', '--timeout-ms', '--sections', '--out', '--help']);
  for (let i = 0; i < argv.length; i += 2) if (!known.has(argv[i])) throw new IdentityError(`Unknown or misplaced argument. ${usage}`);

  const runId = take('--run') ?? '';
  if (!UUID.test(runId)) throw new IdentityError(`--run must be a run UUID. ${usage}`);
  const company = take('--company') ?? '';
  if (!/^[A-Za-z0-9]{1,4}$/.test(company)) throw new IdentityError(`--company must be a company code. ${usage}`);
  const year = take('--year');
  if (year !== undefined && !/^\d{4}$/.test(year)) throw new IdentityError(`--year must be four digits. ${usage}`);
  const period = take('--period') ?? '2025-04';
  if (!/^\d{4}-\d{2}$/.test(period)) throw new IdentityError(`--period must be YYYY-MM. ${usage}`);
  const basis = (take('--basis') ?? 'DOCUMENT') as DiagnosticArgs['basis'];
  if (basis !== 'DOCUMENT' && basis !== 'LOCAL') throw new IdentityError(`--basis must be DOCUMENT or LOCAL. ${usage}`);
  const currency = take('--currency') ?? 'GBP';
  if (!/^[A-Z]{3}$/.test(currency)) throw new IdentityError(`--currency must be a three-letter code. ${usage}`);
  const categoryCode = take('--category') ?? 'F';
  if (!(categoryCode in CATEGORY_NAME)) throw new IdentityError(`--category must be one of ${Object.keys(CATEGORY_NAME).join(', ')}. ${usage}`);
  const timeoutMs = Number(take('--timeout-ms') ?? '30000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new IdentityError(`--timeout-ms must be 1000..120000. ${usage}`);
  const sections = (take('--sections') ?? 'q3,q2,q4,q5').split(',').map((s) => s.trim()) as Section[];
  if (!sections.length || sections.some((s) => !['q3', 'q2', 'q4', 'q5'].includes(s)) || new Set(sections).size !== sections.length) {
    throw new IdentityError(`--sections must be a subset of q3,q2,q4,q5. ${usage}`);
  }
  return { runId, company: company.toUpperCase(), year, period, basis, currency, categoryCode, timeoutMs, sections, out: take('--out') };
}

/** One query at a time, bounded: a slow query fails its step instead of hanging the diagnostic. */
export function withTimeout<T>(query: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const bounded = Promise.race([
    query,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms); }),
  ]);
  bounded.catch(() => undefined); // a raced-out query must not surface later as unhandled
  return bounded.finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * Exact identity resolution (pure, so the tests can pin it): exactly one run row, its load, and
 * exactly one Loads row behind it. No "latest" fallback exists here -- anything else aborts.
 */
export function resolveIdentity(runRows: any[], loadRows: any[], args: DiagnosticArgs) {
  if (runRows.length !== 1) throw new IdentityError(runRows.length === 0 ? 'run not found for --run' : 'ambiguous run rows for --run');
  const run = runRows[0];
  if (args.year !== undefined && String(run.year) !== args.year) throw new IdentityError('run year does not match --year');
  if (!run.load_id || !UUID.test(String(run.load_id))) throw new IdentityError('run has no complete load id');
  if (loadRows.length !== 1) throw new IdentityError(loadRows.length === 0 ? 'load not found for the run' : 'ambiguous load rows for the run');
  const load = loadRows[0];
  return { run: String(run.run_id), load: String(load.load_id), source: String(load.source), client: String(load.client), year: String(run.year) };
}

/**
 * A stored history_currency_mismatch RunProblem value (srv/received-exceptions.ts):
 * `v1|<HSWAE>|<GJAHR>|<BELNR>|<BUZEI>|<ZEKKN>|<posting YYYY-MM-DD>|<local currency>`, with `|` and
 * `\` escaped in fields. Unescaped here, inside the process; the parsed key never leaves it.
 */
export function parseReceiptProblemValue(value: unknown): string[] | null {
  if (typeof value !== 'string') return null;
  const fields: string[] = [];
  let field = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) { field += value[i + 1]; i += 1; }
    else if (ch === '|') { fields.push(field); field = ''; }
    else field += ch;
  }
  fields.push(field);
  if (fields.length !== 8 || fields[0] !== 'v1' || !/^\d{4}-\d{2}-\d{2}$/.test(fields[6])) return null;
  return fields;
}

const keyOf = (...parts: unknown[]): string => parts.map((p) => String(p ?? '')).join('\0');

function keyCounts(keys: string[]) {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const key of keys) { if (seen.has(key)) duplicates += 1; else seen.add(key); }
  return { rows: keys.length, distinct: seen.size, duplicates };
}

function compareKeySets(kept: string[], reference: string[]) {
  const keptSet = new Set(kept);
  const refSet = new Set(reference);
  const common = [...keptSet].filter((k) => refSet.has(k)).length;
  return {
    keptDistinct: keptSet.size,
    referenceDistinct: refSet.size,
    common,
    keptOnly: keptSet.size - common,
    referenceOnly: refSet.size - common,
    keptDuplicates: keyCounts(kept).duplicates,
    referenceDuplicates: keyCounts(reference).duplicates,
  };
}

const sumDecimal = (values: unknown[]): Decimal => values.reduce<Decimal>((total, v) => {
  if (v === null || v === undefined || String(v).trim() === '') return total;
  try { return addDecimal(total, parseDecimal(String(v))); } catch { return total; }
}, ZERO);

const monthOf = (posting: unknown): string => {
  if (posting instanceof Date) return posting.toISOString().slice(0, 7);
  const text = String(posting ?? '');
  return /^\d{4}-\d{2}$/.test(text.slice(0, 7)) ? text.slice(0, 7) : '';
};

/** Quoted literal for the interpolated SQL below; every interpolated value passed the validators above. */
const lit = (value: string): string => `'${value.replaceAll("'", "''")}'`;

export interface DiagnosticOptions { refPrefix?: string }

export async function runDiagnostic(db: any, args: DiagnosticArgs, opts: DiagnosticOptions = {}) {
  const { SELECT } = (cds as any).ql;
  const prefix = opts.refPrefix ?? '"JOD_TESTREF".';
  if (!/^([A-Za-z0-9_"]+\.)?$/.test(prefix)) throw new IdentityError('invalid reference schema prefix');
  const ref = (name: string) => `${prefix}${name}`;
  const q = <T>(label: string, query: Promise<T>) => withTimeout(query, args.timeoutMs, label);
  const category = CATEGORY_NAME[args.categoryCode];

  const result: Record<string, any> = { slice: 'fy2025-compare', status: 'PASS', identity: null, sections: {} };
  let blockedStep: string | null = null;
  let mismatch = false;
  const noteBlocked = (step: string) => { blockedStep ??= step; result.sections[step.split(':')[0]] = { status: 'BLOCKED', step }; };
  const noteMismatch = (section: string) => { mismatch = true; };

  // Step 0: exact identity (run -> load -> source/client), then the company must exist in that load.
  let identity: ReturnType<typeof resolveIdentity>;
  let companyCurrency: string | null = null;
  try {
    const runs: any[] = await q('identity:runs', db.run(SELECT.from('jod.load.Runs').where({ run_id: args.runId })));
    const loads: any[] = runs.length === 1 && runs[0].load_id
      ? await q('identity:loads', db.run(SELECT.from('jod.raw.Loads').where({ load_id: runs[0].load_id })))
      : [];
    identity = resolveIdentity(runs, loads, args);
    const companies: any[] = await q('identity:company', db.run(SELECT
      .from('jod.raw.T001').columns('BUKRS', 'WAERS')
      .where({ load_id: identity.load, source: identity.source, MANDT: identity.client, BUKRS: args.company })));
    if (companies.length !== 1) throw new IdentityError('company is not in the kept load exactly once');
    result.identity = { ...identity, company: args.company };
    companyCurrency = String(companies[0].WAERS ?? '').trim() || null;
  } catch (error) {
    if (error instanceof IdentityError) return { exitCode: 3 as ExitCode, result: { ...result, status: 'IDENTITY_ERROR', reason: error.message } };
    return { exitCode: 2 as ExitCode, result: { ...result, status: 'BLOCKED', blockedStep: 'identity', reason: 'identity read failed' } };
  }

  // Step 0b probe: each reference relation this run needs must exist and be readable (COUNT over no
  // rows). A failure is BLOCKED naming the exact relation -- never a silent zero, never a near-miss.
  const needed: Record<Section, string[]> = {
    q3: ['TR_LEDGER'], q2: ['TR_PO_HIST_EV', 'TR_LEDGER_EV'], q4: ['EXP_PAID'], q5: [],
  };
  const probeOk: Record<string, boolean> = {};
  for (const section of args.sections) {
    for (const name of needed[section]) {
      if (name in probeOk) continue;
      try {
        await q(`probe:${name}`, selectCount(db, `SELECT COUNT(*) AS n FROM ${ref(name)} WHERE 1 = 0`));
        probeOk[name] = true;
      } catch {
        probeOk[name] = false;
        noteBlocked(`probe:${name}`);
        result.probe = { ...(result.probe ?? {}), [name]: 'BLOCKED' };
      }
    }
  }
  if (args.sections.length) result.probe = result.probe ?? Object.fromEntries(Object.keys(probeOk).map((n) => [n, 'OK']));

  const year = identity.year;
  const scoped = { load_id: identity.load, source: identity.source, MANDT: identity.client };

  // Q3 first: exact PO/item membership, kept RAW cohort vs the pre-exclusion reference cohort.
  if (args.sections.includes('q3') && probeOk.TR_LEDGER) {
    try {
      const headers: any[] = await q('q3:kept-headers', db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'BSTYP', 'BEDAT')
        .where({ ...scoped, BUKRS: args.company })));
      const cohort = headers.filter((h) => String(h.BEDAT ?? '').startsWith(year) && String(h.BSTYP) === args.categoryCode);
      const keptKeys: string[] = [];
      for (let at = 0; at < cohort.length; at += 500) {
        const block = cohort.slice(at, at + 500).map((h) => String(h.EBELN));
        const items: any[] = await q('q3:kept-items', db.run(SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP')
          .where({ ...scoped, EBELN: { in: block } })));
        for (const item of items) keptKeys.push(keyOf(args.company, item.EBELN, item.EBELP));
      }
      const refRows = await q('q3:reference', selectRows(db,
        `SELECT EBELN AS ebeln, EBELP AS ebelp, CATEGORY AS category, EXCL_REASON AS excl_reason, DOC_DATE AS doc_date FROM ${ref('TR_LEDGER')} WHERE BUKRS = ${lit(args.company)} AND CATEGORY = ${lit(category)}`,
        ['ebeln', 'ebelp', 'category', 'excl_reason', 'doc_date']));
      const inYear = refRows.filter((r) => String(r.doc_date ?? '').replaceAll('-', '').startsWith(year));
      const referenceKeys = inYear.map((r) => keyOf(args.company, r.ebeln, r.ebelp));
      const split: Record<string, number> = {};
      for (const row of inYear) {
        const outcome = row.excl_reason === null || row.excl_reason === undefined || row.excl_reason === '' ? 'INCLUDED' : String(row.excl_reason);
        split[outcome] = (split[outcome] ?? 0) + 1;
      }
      const cmp = compareKeySets(keptKeys, referenceKeys);
      const bad = cmp.keptOnly > 0 || cmp.referenceOnly > 0 || cmp.keptDuplicates > 0 || cmp.referenceDuplicates > 0;
      if (bad) noteMismatch('q3');
      result.sections.q3 = {
        status: bad ? 'MISMATCH' : 'PASS', company: args.company, year, category,
        ...cmp, referenceSplit: split,
        canonical: 'unavailable', canonicalReason: 'not derived: this diagnostic runs no build',
      };
    } catch (error) {
      noteBlocked('q3'); result.sections.q3 = { status: 'BLOCKED', step: 'q3' };
    }
  } else if (args.sections.includes('q3')) result.sections.q3 = { status: 'BLOCKED', step: 'probe:TR_LEDGER' };

  // Q2: the known Received failing group. Listed keys are parsed from RunProblems in-process and
  // matched against the pre-exclusion reference set; money is compared as booleans only.
  if (args.sections.includes('q2') && probeOk.TR_PO_HIST_EV && probeOk.TR_LEDGER_EV) {
    try {
      const problems: any[] = await q('q2:listed', db.run(SELECT.from('jod.load.RunProblems')
        .columns('document', 'item', 'value', 'amount_document', 'currency_document')
        .where({ run_id: args.runId, code: 'history_currency_mismatch', company_code: args.company })));
      const listed = problems.flatMap((p) => {
        const fields = parseReceiptProblemValue(p.value);
        if (!fields || fields[6].slice(0, 7) !== args.period) return [];
        return [{
          key: keyOf(p.document, p.item, fields[5], '1', fields[2], fields[3], fields[4]),
          amountDocument: p.amount_document, currencyDocument: p.currency_document ? String(p.currency_document) : null,
          localCurrency: fields[7],
        }];
      });
      const periodCode = args.period.replace('-', '');
      const preRows = await q('q2:reference-pre', selectRows(db,
        `SELECT h.EBELN AS ebeln, h.EBELP AS ebelp, h.ZEKKN AS zekkn, h.GJAHR AS gjahr, h.BELNR AS belnr, h.BUZEI AS buzei, h.VGABE AS vgabe, l.CCY_DOC AS ccy_doc, l.CCY_LOCAL AS ccy_local, h.GR_DOC AS gr_doc, h.GR_LOCAL AS gr_local FROM ${ref('TR_PO_HIST_EV')} h JOIN ${ref('TR_LEDGER_EV')} l ON l.BUKRS = h.BUKRS AND l.EBELN = h.EBELN AND l.EBELP = h.EBELP WHERE h.VGABE = '1' AND l.BUKRS = ${lit(args.company)} AND l.CATEGORY = ${lit(category)} AND SUBSTR(h.BUDAT, 1, 6) = ${lit(periodCode)}`,
        ['ebeln', 'ebelp', 'zekkn', 'gjahr', 'belnr', 'buzei', 'vgabe', 'ccy_doc', 'ccy_local', 'gr_doc', 'gr_local']));
      const counted: any[] = await q('q2:counted', db.run(SELECT.from('jod.core.ReceivedEvents')
        .columns('amount_document', 'currency_document', 'amount_local', 'currency_local', 'posting_date')
        .where({ load_id: identity.load, company_code: args.company })));
      const bases: Record<string, any> = {};
      let q2Bad = false;
      for (const basis of ['DOCUMENT', 'LOCAL'] as const) {
        const currency = basis === 'DOCUMENT' ? args.currency : companyCurrency;
        if (!currency) { bases[basis] = { status: 'BLOCKED', step: 'q2:company-currency' }; q2Bad = true; continue; }
        const pre = preRows.filter((r) => String(basis === 'DOCUMENT' ? r.ccy_doc : r.ccy_local) === currency);
        const preKeys = pre.map((r) => keyOf(r.ebeln, r.ebelp, r.zekkn, r.vgabe, r.gjahr, r.belnr, r.buzei));
        const preCount = new Map<string, number>();
        for (const k of preKeys) preCount.set(k, (preCount.get(k) ?? 0) + 1);
        const groupListed = listed.filter((l) => basis === 'DOCUMENT' ? l.currencyDocument === currency : l.localCurrency === currency);
        let once = 0; let missing = 0; let duplicated = 0;
        for (const l of groupListed) {
          const n = preCount.get(l.key) ?? 0;
          if (n === 1) once += 1; else if (n === 0) missing += 1; else duplicated += 1;
        }
        const listedKeySet = new Set(groupListed.map((l) => l.key));
        const post = pre.filter((r, i) => !listedKeySet.has(preKeys[i])).length;
        const groupCounted = counted.filter((c) => monthOf(c.posting_date) === args.period
          && String(basis === 'DOCUMENT' ? c.currency_document : c.currency_local) === currency);
        // DOCUMENT subtracts each listed key's known document leg once. LOCAL stays count-only (the
        // approved rule): its expected money is the pre total unchanged, so a listed local leg left
        // in it is exactly the unexplained residual the publish gate holds on.
        const preSum = sumDecimal(pre.map((r) => basis === 'DOCUMENT' ? r.gr_doc : r.gr_local));
        const expected = basis === 'DOCUMENT'
          ? subtractDecimal(preSum, sumDecimal(groupListed.map((l) => l.amountDocument)))
          : preSum;
        const countedSum = sumDecimal(groupCounted.map((c) => basis === 'DOCUMENT' ? c.amount_document : c.amount_local));
        const moneyMatch = groupCounted.length === 0 ? null : compareDecimal(expected, countedSum) === 0;
        const bad = missing > 0 || duplicated > 0 || moneyMatch === false || (moneyMatch === null && post > 0);
        if (bad) q2Bad = true;
        bases[basis] = {
          currency, pre: pre.length, listed: groupListed.length, post,
          preDuplicates: keyCounts(preKeys).duplicates, listedOnce: once, listedMissing: missing, listedDuplicated: duplicated,
          countedState: groupCounted.length === 0 ? 'absent' : 'present', moneyMatch,
        };
      }
      if (q2Bad) noteMismatch('q2');
      result.sections.q2 = {
        status: q2Bad ? 'MISMATCH' : 'PASS', company: args.company, period: args.period, category, bases,
      };
    } catch (error) {
      noteBlocked('q2'); result.sections.q2 = { status: 'BLOCKED', step: 'q2' };
    }
  } else if (args.sections.includes('q2')) result.sections.q2 = { status: 'BLOCKED', step: 'probe:TR_PO_HIST_EV/TR_LEDGER_EV' };

  // Q4 minimal: Paid class counts (app vs oracle) and cross-year coverage, aggregate only.
  if (args.sections.includes('q4') && probeOk.EXP_PAID) {
    try {
      const appRows: any[] = await q('q4:app', db.run(SELECT.from('jod.core.PaidLines').columns('entry_class', 'source_year', 'month')
        .where({ load_id: identity.load, company_code: args.company })));
      const oracleRows = await q('q4:oracle', selectRows(db,
        `SELECT PAY_CLASS AS pay_class, PERIOD AS period, EVENTS AS events FROM ${ref('EXP_PAID')} WHERE BUKRS = ${lit(args.company)}`,
        ['pay_class', 'period', 'events']));
      const countBy = (rows: any[], get: (r: any) => string, value: (r: any) => number) => {
        const map = new Map<string, number>();
        for (const r of rows) map.set(get(r), (map.get(get(r)) ?? 0) + value(r));
        return Object.fromEntries([...map.entries()].sort());
      };
      const inYearPeriod = (p: unknown) => String(p ?? '').replace('-', '').startsWith(year);
      const appClasses = countBy(appRows, (r) => String(r.entry_class), () => 1);
      const oracleClasses = countBy(oracleRows.filter((r) => inYearPeriod(r.period)), (r) => String(r.pay_class), (r) => Number(r.events) || 0);
      const classes = [...new Set([...Object.keys(appClasses), ...Object.keys(oracleClasses)])].sort();
      const classCountsOk = classes.every((c) => (appClasses[c] ?? 0) === (oracleClasses[c] ?? 0));
      const appCrossYear = appRows.filter((r) => String(r.source_year) !== year).length;
      const oracleCrossYear = oracleRows.filter((r) => !inYearPeriod(r.period)).reduce((n, r) => n + (Number(r.events) || 0), 0);
      const bad = !classCountsOk;
      if (bad) noteMismatch('q4');
      result.sections.q4 = {
        status: bad ? 'MISMATCH' : 'PASS', company: args.company, year,
        appClasses, oracleClasses, classesMatch: classCountsOk,
        appCrossYearEvents: appCrossYear, oracleCrossYearEvents: oracleCrossYear,
      };
    } catch {
      noteBlocked('q4'); result.sections.q4 = { status: 'BLOCKED', step: 'q4' };
    }
  } else if (args.sections.includes('q4')) result.sections.q4 = { status: 'BLOCKED', step: 'probe:EXP_PAID' };

  // Q5 minimal: DPC configured-relation coverage (rows / absent / verified zero, never guessed)
  // and Allocation per-company distribution/reason counts. Aggregate only.
  if (args.sections.includes('q5')) {
    try {
      const { controlRows } = await import('./controls.ts');
      const maps = (cds as any).env?.jod?.load?.controls ?? {};
      let dpc: Record<string, any>;
      if (!maps.dpc_counts) {
        dpc = { state: 'absent', configured: false };
      } else {
        const rows = await q('q5:dpc_counts', controlRows({ db, load_id: identity.load, year, client: identity.client }, maps.dpc_counts,
          ['company_code', 'chain_rows', 'document_rows', 'segment_rows']));
        const mine = rows.filter((r: any) => String(r.company_code) === args.company);
        dpc = mine.length === 0
          ? { state: 'absent', configured: true }
          : (Number(mine[0].chain_rows) === 0 && Number(mine[0].document_rows) === 0 && Number(mine[0].segment_rows) === 0
            ? { state: 'verified_zero', configured: true }
            : { state: 'rows', configured: true, chainRows: Number(mine[0].chain_rows) || 0, documentRows: Number(mine[0].document_rows) || 0, segmentRows: Number(mine[0].segment_rows) || 0 });
      }
      dpc = { ...dpc, company: args.company };

      const headers: any[] = await q('q5:headers', db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'BSTYP', 'BEDAT')
        .where({ ...scoped, BUKRS: args.company })));
      const cohort = headers.filter((h) => String(h.BEDAT ?? '').startsWith(year) && String(h.BSTYP) in CATEGORY_NAME);
      const itemRows: any[] = [];
      for (let at = 0; at < cohort.length; at += 500) {
        const block = cohort.slice(at, at + 500).map((h) => String(h.EBELN));
        const items: any[] = await q('q5:items', db.run(SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP').where({ ...scoped, EBELN: { in: block } })));
        itemRows.push(...items);
      }
      const accountRows: any[] = [];
      for (let at = 0; at < itemRows.length; at += 500) {
        const docs = [...new Set(itemRows.slice(at, at + 500).map((r) => String(r.EBELN)))];
        const rows: any[] = await q('q5:accounts', db.run(SELECT.from('jod.raw.EKKN').columns('EBELN', 'EBELP', 'MENGE', 'VPROZ', 'NETWR')
          .where({ ...scoped, EBELN: { in: docs } })));
        accountRows.push(...rows);
      }
      const byLine = new Map<string, any[]>();
      for (const r of accountRows) addTo(byLine, keyOf(r.EBELN, r.EBELP), r);
      const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';
      const reasons: Record<string, number> = { single: 0, positive_only: 0, zero_in_positive_total: 0, all_zero_total: 0, negative_or_mixed: 0, blank_weight: 0, malformed_weight: 0, no_account_row: 0 };
      const byDistribution: Record<string, number> = {};
      const parsed = (v: unknown): Decimal | null => { try { return parseDecimal(String(v)); } catch { return null; } };
      const sumField = (rows: any[], field: string): Decimal | null => {
        let total = ZERO;
        for (const r of rows) {
          if (blank(r[field])) continue;
          const p = parsed(r[field]);
          if (p === null) return null;
          total = addDecimal(total, p);
        }
        return total;
      };
      for (const item of itemRows) {
        const rows = byLine.get(keyOf(item.EBELN, item.EBELP)) ?? [];
        if (rows.length === 0) { reasons.no_account_row += 1; continue; }
        const percentTotal = sumField(rows, 'VPROZ');
        const quantityTotal = sumField(rows, 'MENGE');
        const distribution = rows.length === 1 ? 'SINGLE'
          : percentTotal !== null && compareDecimal(percentTotal, parseDecimal('100')) === 0 ? 'PERCENT'
          : quantityTotal !== null && compareDecimal(quantityTotal, ZERO) > 0 ? 'QUANTITY' : 'VALUE';
        byDistribution[distribution] = (byDistribution[distribution] ?? 0) + 1;
        if (distribution === 'SINGLE') { reasons.single += 1; continue; }
        const field = { PERCENT: 'VPROZ', QUANTITY: 'MENGE', VALUE: 'NETWR' }[distribution];
        const weights: Decimal[] = [];
        let reason: string | null = null;
        for (const r of rows) {
          if (blank(r[field])) { reason = 'blank_weight'; break; }
          const p = parsed(r[field]);
          if (p === null) { reason = 'malformed_weight'; break; }
          weights.push(p);
        }
        if (!reason) {
          const total = weights.reduce((t, w) => addDecimal(t, w), ZERO);
          const anyNegative = weights.some((w) => compareDecimal(w, ZERO) < 0);
          const anyZero = weights.some((w) => compareDecimal(w, ZERO) === 0);
          reason = anyNegative || compareDecimal(total, ZERO) < 0 ? 'negative_or_mixed'
            : compareDecimal(total, ZERO) === 0 ? 'all_zero_total'
            : anyZero ? 'zero_in_positive_total' : 'positive_only';
        }
        reasons[reason] += 1;
      }
      const allocBad = reasons.blank_weight > 0 || reasons.malformed_weight > 0 || reasons.all_zero_total > 0
        || reasons.negative_or_mixed > 0 || reasons.zero_in_positive_total > 0;
      const dpcBlocked = dpc.state === 'absent';
      if (allocBad) noteMismatch('q5');
      if (dpcBlocked) noteBlocked('q5:dpc_counts');
      result.sections.q5 = {
        status: dpcBlocked ? 'BLOCKED' : allocBad ? 'MISMATCH' : 'PASS',
        ...(dpcBlocked ? { step: 'q5:dpc_counts' } : {}),
        dpc, allocation: { company: args.company, lines: itemRows.length, byDistribution, reasons },
      };
    } catch {
      noteBlocked('q5'); result.sections.q5 = { status: 'BLOCKED', step: 'q5' };
    }
  }

  const exitCode: ExitCode = blockedStep ? 2 : mismatch ? 1 : 0;
  result.status = blockedStep ? 'BLOCKED' : mismatch ? 'MISMATCH' : 'PASS';
  if (blockedStep) result.blockedStep = blockedStep;
  return { exitCode, result };
}

/** The process entry: loads only the db model, connects via the existing runtime config, prints JSON. */
export async function main(argv: string[]): Promise<ExitCode> {
  if (argv.includes('--help')) { process.stdout.write(`${usage}\n`); return 0; }
  let args: DiagnosticArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    const e = error instanceof IdentityError ? error : new IdentityError('invalid arguments');
    process.stdout.write(`${JSON.stringify({ slice: 'fy2025-compare', status: 'IDENTITY_ERROR', reason: e.message })}\n`);
    return 3;
  }
  (cds as any).model = (cds as any).compile.for.nodejs(await (cds as any).load('db'));
  const db = await (cds as any).connect.to('db');
  db.model ??= (cds as any).model;
  try {
    const { exitCode, result } = await runDiagnostic(db, args);
    const text = `${JSON.stringify(result)}\n`;
    process.stdout.write(text);
    if (args.out) await writeFile(args.out, text, 'utf8');
    return exitCode;
  } finally {
    await db.disconnect?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    process.stderr.write(`Diagnostic crashed: ${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(2);
  });
}
