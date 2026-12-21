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
//   The Q2 `money` detail decomposes the counted-vs-expected residual into a counted part and a
//   listed part (see the Q2 block below); its internal sums never leave the process either -- only
//   booleans, signs and counts are reported. Q6 output likewise carries only the company code, basis names, counts and booleans -- never an
//   amount; the sole exception is the all-companies `diffs`, which also carries the currency code
//   itself as an allowed group key (still never an amount, period or document key). The Q6
//   mismatching-company `lineKeys` counts are likewise counts only (no currency at all): the
//   reference-only split carries TR_LEDGER exclusion-reason names and the app-only split carries
//   app ledger state names, both sanitized to catalogue-like tokens inside this process. The
//   app-only keys are additionally split by the TR_LEDGER reason for the same company/EBELN/EBELP
//   key (INCLUDED when present with no reason, NOT_IN_LEDGER when no TR_LEDGER row exists), so a
//   reference exclusion can be told apart from a key the reference never held -- counts only.
// - Identity is exact: --run must resolve to exactly one Runs row and its load to exactly one Loads
//   row. There is no fallback to "latest" anywhere. Absence is never read as zero.
// - It runs no build: the app canonical ledger count is reported `unavailable`, never derived here.
//   Q6 (opt-in, off by default) reads the PO ledger read-only and aggregates its unsigned net groups
//   exactly as the measures' build-control checks do; it still writes nothing and runs no build.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { selectCount, selectRows } from './sql.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, type Decimal } from '../srv/measures/decimal.ts';
import { addTo } from '../srv/group.ts';

const CATEGORY_NAME: Record<string, string> = { F: 'PO', K: 'CONTRACT', L: 'SCHEDULING_AGREEMENT', A: 'RFQ' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO: Decimal = { coefficient: 0n, scale: 0 };

export type Section = 'q3' | 'q2' | 'q4' | 'q5' | 'q6';
export type ExitCode = 0 | 1 | 2 | 3; // 0 PASS, 1 MISMATCH, 2 BLOCKED, 3 identity error

export interface DiagnosticArgs {
  runId: string; company: string; year?: string; period: string;
  currency: string; categoryCode: string; timeoutMs: number; sections: Section[]; out?: string;
}

/**
 * Row cap for every whole-company read (QUESTION on PR #243): one company in one year is a few
 * thousand PO lines / receipts (docs/test-evidence/sql/50-expected-po-side.sql records 4,035 PO
 * lines), so 100,000 rows is >20x the expected volume. Filters are pushed into SQL wherever the
 * stored format is proven (category, event month/period, posting-date range, PO-number blocks);
 * a read that still exceeds the cap is BLOCKED with `truncated: true`, never silently passed on a
 * partial population.
 */
export const ROW_CAP = 100000;

// Default sections stay q3,q2,q4,q5: q6 is opt-in only (`--sections q6`) so default runs stay short.
const usage = 'Usage: node load/diagnose-fy2025.ts --run <uuid> --company <code> [--year YYYY] [--period YYYY-MM] [--currency CCC] [--category F] [--timeout-ms N] [--sections q3,q2,q4,q5|q6] [--out file]';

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
  const known = new Set(['--run', '--company', '--year', '--period', '--currency', '--category', '--timeout-ms', '--sections', '--out', '--help']);
  for (let i = 0; i < argv.length; i += 2) if (!known.has(argv[i])) throw new IdentityError(`Unknown or misplaced argument. ${usage}`);

  const runId = take('--run') ?? '';
  if (!UUID.test(runId)) throw new IdentityError(`--run must be a run UUID. ${usage}`);
  const company = take('--company') ?? '';
  if (!/^[A-Za-z0-9]{1,4}$/.test(company)) throw new IdentityError(`--company must be a company code. ${usage}`);
  const year = take('--year');
  if (year !== undefined && !/^\d{4}$/.test(year)) throw new IdentityError(`--year must be four digits. ${usage}`);
  const period = take('--period') ?? '2025-04';
  if (!/^\d{4}-\d{2}$/.test(period)) throw new IdentityError(`--period must be YYYY-MM. ${usage}`);
  const currency = take('--currency') ?? 'GBP';
  if (!/^[A-Z]{3}$/.test(currency)) throw new IdentityError(`--currency must be a three-letter code. ${usage}`);
  const categoryCode = take('--category') ?? 'F';
  if (!(categoryCode in CATEGORY_NAME)) throw new IdentityError(`--category must be one of ${Object.keys(CATEGORY_NAME).join(', ')}. ${usage}`);
  const timeoutMs = Number(take('--timeout-ms') ?? '30000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new IdentityError(`--timeout-ms must be 1000..120000. ${usage}`);
  const sections = (take('--sections') ?? 'q3,q2,q4,q5').split(',').map((s) => s.trim()) as Section[];
  if (!sections.length || sections.some((s) => !['q3', 'q2', 'q4', 'q5', 'q6'].includes(s)) || new Set(sections).size !== sections.length) {
    throw new IdentityError(`--sections must be a subset of q3,q2,q4,q5,q6 (default q3,q2,q4,q5; q6 opt-in). ${usage}`);
  }
  return { runId, company: company.toUpperCase(), year, period, currency, categoryCode, timeoutMs, sections, out: take('--out') };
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

/**
 * Q6 (control-aggregation comparison): internal-only group shape. Amounts carried here never leave
 * the process; every exported summary is counts and booleans per basis only, except the
 * all-companies `diffs`, which also carry the currency code as an allowed group key.
 */
export interface Q6Group {
  company_code: string; basis: string; currency: string; count: number; total: string;
  category?: string; period?: string;
}

export interface Q6LedgerLine {
  company_code: string; document_category: string; document_date: string;
  net_document: string; currency_document: string; net_local: string; currency_local: string;
  // Present on real poLedger lines (srv/po-ledger.ts LedgerLine:45-53); optional so the group-only
  // callers above stay unchanged. Consumed only by compareQ6LineKeys, inside the process.
  document_key?: string; line_key?: string; item_state?: string;
}

export interface Q6GroupComparison {
  controlPresent: boolean; appPresent: boolean;
  countsEqual: boolean; amountsEqual: boolean; signOnly: boolean;
  controlOnly: boolean; appOnly: boolean;
}

export interface Q6BasisSummary {
  groups: number; controlGroups: number; appGroups: number;
  countsEqual: boolean; amountsEqual: boolean;
  countsEqualGroups: number; amountsEqualGroups: number; signOnlyGroups: number;
  controlOnlyGroups: number; appOnlyGroups: number;
}

/** Default cap on companies reported in the all-companies Q6 summary (totals are always exact). */
export const Q6_MAX_REPORTED_COMPANIES = 40;

/** Cap on diverging groups reported per measure/basis in the all-companies Q6 summary. */
export const Q6_MAX_DIFFS_PER_BASIS = 3;

/**
 * One diverging Q6 group (counts and booleans only): `currency` is the allowed group key;
 * `controlGroups`/`appGroups` are 1/0 when the group exists on only one side (its count then
 * sits on that side and is 0 on the other). No amount, period or document key is ever carried.
 */
export interface Q6GroupDiff {
  currency: string; controlGroups: number; appGroups: number;
  controlCount: number; appCount: number;
  countsEqual: boolean; amountsEqual: boolean; signOnly: boolean;
}

/** Value-free per-basis slice of the all-companies Q6 summary: booleans and counts only,
 * plus at most `Q6_MAX_DIFFS_PER_BASIS` diverging groups (`diffs`, sorted by currency). */
export interface Q6CompanyBasisSummary {
  groups: number; countsEqual: boolean; amountsEqual: boolean;
  signOnlyGroups: number; controlOnlyGroups: number; appOnlyGroups: number;
  diffs: Q6GroupDiff[];
}

/**
 * Line-level key counts for one mismatching company (counts only, no currency, no key, no amount):
 * distinct company/EBELN/EBELP keys common to both sides or present on one side only, plus duplicate
 * rows beyond the first per key on each side. `referenceOnlyByReason` splits the reference-only keys
 * by their TR_LEDGER EXCL_REASON catalogue name (null reads as INCLUDED, mirroring Q3); a reason that
 * is not a plain catalogue-like token (no digits, so it cannot carry a document number or amount)
 * reads as OTHER, so only the reason name can ever leave the process. `appOnlyByState` splits the
 * app-only keys by the app ledger line's item state (or its document category when no usable state
 * rides along, else UNKNOWN), likewise sanitized. `appOnlyByReferenceReason` splits the app-only
 * keys by the TR_LEDGER exclusion reason for the same company/EBELN/EBELP key (null reads as
 * INCLUDED, exactly as above), or NOT_IN_LEDGER when no TR_LEDGER row exists for the key at all --
 * so an app-only line the reference excluded is told apart from one it never held.
 */
export interface Q6LineKeyCounts {
  common: number; appOnly: number; referenceOnly: number;
  appDuplicates: number; referenceDuplicates: number;
  referenceOnlyByReason: Record<string, number>;
  appOnlyByState: Record<string, number>;
  appOnlyByReferenceReason: Record<string, number>;
}

export interface Q6CompanySummary {
  company: string;
  committed: Record<'DOCUMENT' | 'LOCAL', Q6CompanyBasisSummary>;
  open: Record<'DOCUMENT' | 'LOCAL', Q6CompanyBasisSummary>;
  /** Present only on mismatching companies (the same capped list), when line keys were read. */
  lineKeys?: Q6LineKeyCounts;
}

/** `total` = companies in the control/app union; `mismatched` = all of them with any mismatch;
 * `first` = at most the cap, in sorted company order. No amounts, periods or document keys, ever;
 * a currency code appears only as the group key inside a `diffs` entry. */
export interface Q6CompaniesSummary {
  total: number; mismatched: number; first: Q6CompanySummary[];
}

const tryDecimal = (value: unknown): Decimal | null => {
  try { return parseDecimal(String(value)); } catch { return null; }
};

/**
 * Per-group Q6 booleans (internal): exact decimal amount equality like `sameAmount`
 * (srv/invoiced.ts:337: compareDecimal(parseDecimal(a), parseDecimal(b)) === 0). A sign-only
 * difference is absolute values equal with opposite signs on a nonzero amount. An unparseable
 * amount is never equal and never sign-only.
 */
export function compareQ6Group(control: Q6Group | undefined, app: Q6Group | undefined): Q6GroupComparison {
  const controlPresent = control !== undefined;
  const appPresent = app !== undefined;
  const countsEqual = controlPresent && appPresent && Number(control!.count) === Number(app!.count);
  const controlAmount = controlPresent ? tryDecimal(control!.total) : null;
  const appAmount = appPresent ? tryDecimal(app!.total) : null;
  const amountsEqual = controlAmount !== null && appAmount !== null && compareDecimal(controlAmount, appAmount) === 0;
  const signOnly = !amountsEqual && controlAmount !== null && appAmount !== null
    && controlAmount.coefficient !== 0n
    && compareDecimal({ coefficient: controlAmount.coefficient < 0n ? -controlAmount.coefficient : controlAmount.coefficient, scale: controlAmount.scale },
      { coefficient: appAmount.coefficient < 0n ? -appAmount.coefficient : appAmount.coefficient, scale: appAmount.scale }) === 0
    && (controlAmount.coefficient < 0n) !== (appAmount.coefficient < 0n);
  return {
    controlPresent, appPresent, countsEqual, amountsEqual, signOnly,
    controlOnly: controlPresent && !appPresent, appOnly: appPresent && !controlPresent,
  };
}

/** One reference line key (internal only): the TR_LINE_EXP population for one company. */
export interface Q6ReferenceLine {
  company_code: string; ebeln: string; ebelp: string;
}

/** One TR_LEDGER exclusion-reason row for a reference key (internal only). */
export interface Q6ReferenceReason {
  company_code: string; ebeln: string; ebelp: string; excl_reason?: string | null;
}

// Catalogue-like tokens only (the ledger reasons in docs/test-evidence/sql/30-ledger.sql:19-22 are
// 'unknown category', 'negative net', 'no PO rate', 'history currency'): letters, spaces, '-' and
// '_' with no digits, so a reason carrying a value (a document number, an amount) can never pass
// through verbatim -- it reads as OTHER instead.
const CATALOGUE_TOKEN = /^[A-Za-z][A-Za-z0-9 _-]*$/;
const catalogueName = (value: unknown, empty: string): string => {
  const text = String(value ?? '').trim();
  if (!text) return empty;
  return text.length <= 64 && CATALOGUE_TOKEN.test(text) && !/\d/.test(text) ? text : 'OTHER';
};
const STATE_TOKEN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const stateName = (value: unknown): string => {
  const text = String(value ?? '').trim().toUpperCase();
  return text.length <= 32 && STATE_TOKEN.test(text) && !/\d/.test(text) ? text : 'UNKNOWN';
};

const sortedCounts = (counts: Map<string, number>): Record<string, number> =>
  Object.fromEntries([...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * Line-level key comparison for one mismatching company (pure, internal keys only): app side is the
 * company's poLedger lines (document_key/line_key, the EBELN/EBELP pair), reference side is the
 * caller's TR_LINE_EXP keys for the same company/year cohort. App lines without a document/line key
 * cannot form a key and are skipped, never guessed into one. For each distinct reference-only key the
 * TR_LEDGER reason (first non-empty reason rows win) is bucketed by catalogue name; for each distinct
 * app-only key the first app line's item state (else document category, else UNKNOWN) is bucketed, and
 * the same key's TR_LEDGER reason is bucketed too (INCLUDED for a present null reason, NOT_IN_LEDGER
 * when `referenceReasons` holds no row at all for the key).
 * Duplicate counts are rows beyond the first per key, on each side separately.
 */
export function compareQ6LineKeys(
  company: string,
  appLines: Q6LedgerLine[],
  referenceLines: Q6ReferenceLine[],
  referenceReasons: Q6ReferenceReason[] = [],
): Q6LineKeyCounts {
  const appKeys: string[] = [];
  const appStateByKey = new Map<string, string>();
  for (const line of appLines) {
    if (String(line.company_code) !== company) continue;
    if (line.document_key === undefined || line.line_key === undefined) continue;
    const key = keyOf(company, line.document_key, line.line_key);
    appKeys.push(key);
    if (!appStateByKey.has(key)) {
      appStateByKey.set(key, line.item_state !== undefined && String(line.item_state).trim() !== ''
        ? stateName(line.item_state)
        : line.document_category !== undefined && String(line.document_category).trim() !== ''
          ? stateName(line.document_category)
          : 'UNKNOWN');
    }
  }
  const referenceKeys = referenceLines
    .filter((line) => String(line.company_code) === company)
    .map((line) => keyOf(company, line.ebeln, line.ebelp));
  const reasonByKey = new Map<string, string>();
  for (const row of referenceReasons) {
    if (String(row.company_code) !== company) continue;
    const key = keyOf(company, row.ebeln, row.ebelp);
    if (!reasonByKey.has(key) || (reasonByKey.get(key) === 'INCLUDED' && row.excl_reason)) {
      reasonByKey.set(key, catalogueName(row.excl_reason, 'INCLUDED'));
    }
  }
  const appSet = new Set(appKeys);
  const referenceSet = new Set(referenceKeys);
  const byReason = new Map<string, number>();
  const byState = new Map<string, number>();
  const byReferenceReason = new Map<string, number>();
  let common = 0;
  for (const key of referenceSet) {
    if (appSet.has(key)) { common += 1; continue; }
    const reason = reasonByKey.get(key) ?? 'INCLUDED';
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  let appOnly = 0;
  for (const key of appSet) {
    if (referenceSet.has(key)) continue;
    appOnly += 1;
    const state = appStateByKey.get(key) ?? 'UNKNOWN';
    byState.set(state, (byState.get(state) ?? 0) + 1);
    const referenceReason = reasonByKey.has(key) ? reasonByKey.get(key)! : 'NOT_IN_LEDGER';
    byReferenceReason.set(referenceReason, (byReferenceReason.get(referenceReason) ?? 0) + 1);
  }
  return {
    common,
    appOnly,
    referenceOnly: referenceSet.size - common,
    appDuplicates: keyCounts(appKeys).duplicates,
    referenceDuplicates: keyCounts(referenceKeys).duplicates,
    referenceOnlyByReason: sortedCounts(byReason),
    appOnlyByState: sortedCounts(byState),
    appOnlyByReferenceReason: sortedCounts(byReferenceReason),
  };
}

/**
 * The app canonical unsigned-net contributions Q6 compares, replicating the build-control
 * aggregations exactly: srv/measures/committed.ts:132-142 (`verifyControls` actual: per row, per
 * DOCUMENT/LOCAL leg, count + 1 and total += the unsigned net) and the identical net aggregation in
 * srv/measures/openCommitment.ts:161-175 (`actualNet`). Category and document month ride along
 * (internal only) so the post-cohort comparison can apply the documented year/category cohort.
 */
export function netBuildContributions(lines: Q6LedgerLine[], company: string): Q6Group[] {
  const rows: Q6Group[] = [];
  for (const line of lines) {
    if (String(line.company_code) !== company) continue;
    const period = /^\d{4}-\d{2}/.test(String(line.document_date ?? '')) ? String(line.document_date).slice(0, 7) : undefined;
    for (const [basis, currency, net] of [
      ['DOCUMENT', line.currency_document, line.net_document],
      ['LOCAL', line.currency_local, line.net_local],
    ] as const) {
      rows.push({
        company_code: company, basis, currency: String(currency), count: 1, total: String(net),
        category: String(line.document_category), ...(period ? { period } : {}),
      });
    }
  }
  return rows;
}

interface Q6Collapsed { basis: string; currency: string; count: number; total: Decimal | null }

// A mapped period is year-filtered by `controlRows` and dropped from its output, so it is absent
// here; an unmapped period is absent without any year filtering, and an unmapped category is
// simply unknown. Absent cohort fields are unknown and pass the cohort test, never guessed --
// only a field actually present on the row is restricted by the cohort.
const inQ6Cohort = (row: Q6Group, cohort?: { year: string; category: string }): boolean =>
  cohort === undefined
  || ((row.category === undefined || row.category === cohort.category)
    && (row.period === undefined || row.period.startsWith(cohort.year)));

function collapseQ6Groups(groups: Q6Group[], company: string, cohort?: { year: string; category: string }): Map<string, Q6Collapsed> {
  const collapsed = new Map<string, Q6Collapsed>();
  for (const row of groups) {
    if (String(row.company_code) !== company || !inQ6Cohort(row, cohort)) continue;
    const key = keyOf(row.basis, row.currency);
    const found = collapsed.get(key) ?? { basis: String(row.basis), currency: String(row.currency), count: 0, total: ZERO };
    const amount = tryDecimal(row.total);
    found.count += Number(row.count) || 0;
    // An unparseable amount poisons the collapsed total (never equal, never sign-only); never guessed.
    found.total = found.total !== null && amount !== null ? addDecimal(found.total, amount) : null;
    collapsed.set(key, found);
  }
  return collapsed;
}

// Exact decimal text for a collapsed total, internal only (never printed).
const toFixedQ6 = (value: Decimal): string => {
  const sign = value.coefficient < 0n ? '-' : '';
  const digits = (value.coefficient < 0n ? -value.coefficient : value.coefficient).toString().padStart(value.scale + 1, '0');
  return value.scale === 0 ? `${sign}${digits}` : `${sign}${digits.slice(0, -value.scale)}.${digits.slice(-value.scale)}`;
};

/**
 * Q6 summary per basis (value-free): collapses each side to company/basis/currency groups (summing
 * counts and exact-decimal amounts in-process), then counts groups by comparison outcome. With
 * `cohort`, both sides are first restricted to the documented app year/category cohort, so a control
 * holding other categories/periods shows up pre-cohort and not post-cohort.
 *
 * Canonical-grain contract: Q6 aggregates to the app's canonical grain (company, basis, currency)
 * by SUMMING any extra mapped dimensions (e.g. a mapped `category`) that split one canonical
 * group; duplicate canonical keys after that summing are counted and reported in the summaries
 * (and in `relationRows` vs `distinctGroupKeys` in the section output). Note the build differs:
 * `verifyControls` (srv/measures/committed.ts:152, openCommitment.ts likewise) rejects duplicate
 * expected keys, so a control exposing extra keys is aggregated here but would be refused by the
 * build.
 */
export function compareQ6Groups(controlGroups: Q6Group[], appGroups: Q6Group[], company: string,
  cohort?: { year: string; category: string }): Record<string, Q6BasisSummary> {
  const control = collapseQ6Groups(controlGroups, company, cohort);
  const app = collapseQ6Groups(appGroups, company, cohort);
  const bases = [...new Set([...control.values(), ...app.values()].map((g) => g.basis))].sort();
  const out: Record<string, Q6BasisSummary> = {};
  for (const basis of bases) {
    const controlKeys = [...control.keys()].filter((k) => control.get(k)!.basis === basis);
    const appKeys = [...app.keys()].filter((k) => app.get(k)!.basis === basis);
    const summary: Q6BasisSummary = {
      groups: 0, controlGroups: controlKeys.length, appGroups: appKeys.length,
      countsEqual: false, amountsEqual: false,
      countsEqualGroups: 0, amountsEqualGroups: 0, signOnlyGroups: 0,
      controlOnlyGroups: 0, appOnlyGroups: 0,
    };
    for (const key of new Set([...controlKeys, ...appKeys])) {
      const c = control.get(key);
      const a = app.get(key);
      const cmp = compareQ6Group(
        c ? { company_code: company, basis: c.basis, currency: c.currency, count: c.count, total: c.total !== null ? toFixedQ6(c.total) : 'invalid' } : undefined,
        a ? { company_code: company, basis: a.basis, currency: a.currency, count: a.count, total: a.total !== null ? toFixedQ6(a.total) : 'invalid' } : undefined);
      summary.groups += 1;
      if (cmp.countsEqual) summary.countsEqualGroups += 1;
      if (cmp.amountsEqual) summary.amountsEqualGroups += 1;
      if (cmp.signOnly) summary.signOnlyGroups += 1;
      if (cmp.controlOnly) summary.controlOnlyGroups += 1;
      if (cmp.appOnly) summary.appOnlyGroups += 1;
    }
    summary.countsEqual = summary.groups > 0 && summary.countsEqualGroups === summary.groups;
    summary.amountsEqual = summary.groups > 0 && summary.amountsEqualGroups === summary.groups;
    out[basis] = summary;
  }
  return out;
}

/**
 * The diverging groups of one basis (pre-cohort, like the all-companies summary), sorted by
 * currency and capped at `Q6_MAX_DIFFS_PER_BASIS`: the first diverging groups, described with
 * counts and booleans only. A group present on one side only reports `controlGroups`/`appGroups`
 * 1/0, its count on that side and 0 on the other. Amounts stay in-process (via `compareQ6Group`).
 */
function q6GroupDiffs(controlGroups: Q6Group[], appGroups: Q6Group[], company: string, basis: string): Q6GroupDiff[] {
  const control = collapseQ6Groups(controlGroups, company);
  const app = collapseQ6Groups(appGroups, company);
  const currencies = [...new Set([...control.values(), ...app.values()]
    .filter((g) => g.basis === basis).map((g) => g.currency))].sort();
  const diffs: Q6GroupDiff[] = [];
  for (const currency of currencies) {
    const key = keyOf(basis, currency);
    const c = control.get(key);
    const a = app.get(key);
    const toGroup = (g: Q6Collapsed | undefined): Q6Group | undefined =>
      (g ? { company_code: company, basis: g.basis, currency: g.currency, count: g.count, total: g.total !== null ? toFixedQ6(g.total) : 'invalid' } : undefined);
    const cmp = compareQ6Group(toGroup(c), toGroup(a));
    if (cmp.countsEqual && cmp.amountsEqual) continue;
    diffs.push({
      currency,
      controlGroups: c ? 1 : 0, appGroups: a ? 1 : 0,
      controlCount: c ? c.count : 0, appCount: a ? a.count : 0,
      countsEqual: cmp.countsEqual, amountsEqual: cmp.amountsEqual, signOnly: cmp.signOnly,
    });
    if (diffs.length >= Q6_MAX_DIFFS_PER_BASIS) break;
  }
  return diffs;
}

const emptyQ6CompanyBasis = (): Q6CompanyBasisSummary => ({
  groups: 0, countsEqual: false, amountsEqual: false,
  signOnlyGroups: 0, controlOnlyGroups: 0, appOnlyGroups: 0, diffs: [],
});

/**
 * All-companies Q6 summary (value-free): for every company in the union of the control groups and
 * the app canonical groups (sorted), compare each measure (committed/open) against the app unsigned
 * net on both bases. The comparison is pre-cohort (no cohort restriction), like the measures'
 * `verifyControls`: every control row counts, so a company whose control rows diverge for any
 * reason -- the failure the all-company build net checks hit while SA01 passes -- is named here.
 * Only the first `maxReportedCompanies` mismatching companies are listed; `total`/`mismatched`
 * always carry the exact counts. Each listed company's per-measure/per-basis slice also carries
 * `diffs`: the first diverging groups (at most `Q6_MAX_DIFFS_PER_BASIS`, sorted by currency) with
 * counts and booleans only -- a basis that agrees carries an empty array. A basis absent on both
 * sides for a company reads as not-equal (groups 0), never as a match. Pure: callers pass
 * groups/lines already read, so this adds no reads.
 */
export function summarizeQ6Companies(
  controls: { committed: Q6Group[]; open: Q6Group[] },
  appLines: Q6LedgerLine[],
  maxReportedCompanies: number = Q6_MAX_REPORTED_COMPANIES,
): Q6CompaniesSummary {
  const companies = new Set<string>();
  for (const groups of [controls.committed, controls.open]) {
    for (const group of groups) {
      const company = String(group.company_code ?? '');
      if (company) companies.add(company);
    }
  }
  for (const line of appLines) {
    const company = String(line.company_code ?? '');
    if (company) companies.add(company);
  }
  const sorted = [...companies].sort();
  const first: Q6CompanySummary[] = [];
  let mismatched = 0;
  for (const company of sorted) {
    const appGroups = netBuildContributions(appLines, company);
    const entry: Q6CompanySummary = {
      company,
      committed: { DOCUMENT: emptyQ6CompanyBasis(), LOCAL: emptyQ6CompanyBasis() },
      open: { DOCUMENT: emptyQ6CompanyBasis(), LOCAL: emptyQ6CompanyBasis() },
    };
    let companyMismatch = false;
    for (const measure of ['committed', 'open'] as const) {
      const summary = compareQ6Groups(controls[measure], appGroups, company);
      for (const basis of ['DOCUMENT', 'LOCAL'] as const) {
        const basisSummary = summary[basis];
        if (basisSummary) {
          entry[measure][basis] = {
            groups: basisSummary.groups,
            countsEqual: basisSummary.countsEqual,
            amountsEqual: basisSummary.amountsEqual,
            signOnlyGroups: basisSummary.signOnlyGroups,
            controlOnlyGroups: basisSummary.controlOnlyGroups,
            appOnlyGroups: basisSummary.appOnlyGroups,
            diffs: q6GroupDiffs(controls[measure], appGroups, company, basis),
          };
        }
        const picked = entry[measure][basis];
        if (!picked.countsEqual || !picked.amountsEqual) companyMismatch = true;
      }
    }
    if (companyMismatch) {
      mismatched += 1;
      if (first.length < maxReportedCompanies) first.push(entry);
    }
  }
  return { total: sorted.length, mismatched, first };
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

export interface DiagnosticOptions { refPrefix?: string; rowCap?: number; maxReportedCompanies?: number }

export async function runDiagnostic(db: any, args: DiagnosticArgs, opts: DiagnosticOptions = {}) {
  const { SELECT } = (cds as any).ql;
  const prefix = opts.refPrefix ?? '"JOD_TESTREF".';
  if (!/^([A-Za-z0-9_"]+\.)?$/.test(prefix)) throw new IdentityError('invalid reference schema prefix');
  const rowCap = opts.rowCap ?? ROW_CAP;
  if (!Number.isInteger(rowCap) || rowCap < 0) throw new IdentityError('invalid row cap');
  const maxReportedCompanies = opts.maxReportedCompanies ?? Q6_MAX_REPORTED_COMPANIES;
  if (!Number.isInteger(maxReportedCompanies) || maxReportedCompanies < 0) throw new IdentityError('invalid max reported companies');
  const ref = (name: string) => `${prefix}${name}`;
  const q = <T>(label: string, query: Promise<T>) => withTimeout(query, args.timeoutMs, label);
  const category = CATEGORY_NAME[args.categoryCode];

  const result: Record<string, any> = { slice: 'fy2025-compare', status: 'PASS', identity: null, sections: {} };
  let blockedStep: string | null = null;
  let mismatch = false;
  const noteBlocked = (step: string) => {
    blockedStep ??= step;
    // Probe failures record only the actual `probe:<relation>` step (in `blockedStep`/`result.probe`
    // and the owning section's step); `sections` holds only q-section entries, never a `probe` section.
    if (!step.startsWith('probe:')) result.sections[step.split(':')[0]] = { status: 'BLOCKED', step };
  };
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
    // Q6's group comparison reads configured relations (like Q5's dpc_counts), but its mismatching-
    // company lineKeys read the reference per-line population: TR_LINE_EXP (the included lines the
    // committed_build/open_build control views CTL_NET are built over, docs/runbooks/
    // oracle-control-views.sql:12-18; TR_LINE_EXP itself is TR_LEDGER restricted to
    // EXCL_REASON IS NULL, docs/test-evidence/sql/40-line-exp.sql:19) for the keys, and TR_LEDGER
    // for the reference-only exclusion reasons. Both are probed like every other section's relations.
    q3: ['TR_LEDGER'], q2: ['TR_PO_HIST_EV', 'TR_LEDGER_EV'], q4: ['EXP_PAID'], q5: [], q6: ['TR_LINE_EXP', 'TR_LEDGER'],
  };
  const probeOk: Record<string, boolean> = {};
  for (const section of args.sections) {
    for (const name of needed[section]) {
      if (name in probeOk) continue;
      try {
        await q(`probe:${name}`, selectCount(db, `SELECT COUNT(*) AS n FROM ${ref(name)} WHERE 1 = 0`));
        probeOk[name] = true;
        result.probe = { ...(result.probe ?? {}), [name]: 'OK' };
      } catch {
        probeOk[name] = false;
        noteBlocked(`probe:${name}`);
        result.probe = { ...(result.probe ?? {}), [name]: 'BLOCKED' };
      }
    }
  }
  if (args.sections.length && result.probe === undefined) result.probe = {};

  const year = identity.year;
  const scoped = { load_id: identity.load, source: identity.source, MANDT: identity.client };

  // Q3 first: exact PO/item membership, kept RAW cohort vs the pre-exclusion reference cohort.
  if (args.sections.includes('q3') && probeOk.TR_LEDGER) {
    try {
      const headers: any[] = await q('q3:kept-headers', db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'BSTYP', 'BEDAT')
        .where({ ...scoped, BUKRS: args.company, BSTYP: args.categoryCode }).limit(rowCap + 1)));
      if (headers.length > rowCap) throw new BlockedError('q3:row-cap', 'kept headers exceed the row cap');
      const cohort = headers.filter((h) => String(h.BEDAT ?? '').startsWith(year) && String(h.BSTYP) === args.categoryCode);
      const keptKeys: string[] = [];
      for (let at = 0; at < cohort.length; at += 500) {
        const block = cohort.slice(at, at + 500).map((h) => String(h.EBELN));
        const items: any[] = await q('q3:kept-items', db.run(SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP')
          .where({ ...scoped, EBELN: { in: block } })));
        for (const item of items) keptKeys.push(keyOf(args.company, item.EBELN, item.EBELP));
      }
      const refRows = await q('q3:reference', selectRows(db,
        `SELECT EBELN AS ebeln, EBELP AS ebelp, CATEGORY AS category, EXCL_REASON AS excl_reason, DOC_DATE AS doc_date FROM ${ref('TR_LEDGER')} WHERE BUKRS = ${lit(args.company)} AND CATEGORY = ${lit(category)} AND SUBSTR(DOC_DATE, 1, 4) = ${lit(year)} LIMIT ${rowCap + 1}`,
        ['ebeln', 'ebelp', 'category', 'excl_reason', 'doc_date']));
      if (refRows.length > rowCap) throw new BlockedError('q3:row-cap', 'reference ledger exceeds the row cap');
      const inYear = refRows;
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
      const step = error instanceof BlockedError ? error.step : 'q3';
      noteBlocked(step); result.sections.q3 = { status: 'BLOCKED', step, ...(error instanceof BlockedError ? { truncated: true } : {}) };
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
        `SELECT h.EBELN AS ebeln, h.EBELP AS ebelp, h.ZEKKN AS zekkn, h.GJAHR AS gjahr, h.BELNR AS belnr, h.BUZEI AS buzei, h.VGABE AS vgabe, l.CCY_DOC AS ccy_doc, l.CCY_LOCAL AS ccy_local, h.GR_DOC AS gr_doc, h.GR_LOCAL AS gr_local FROM ${ref('TR_PO_HIST_EV')} h JOIN ${ref('TR_LEDGER_EV')} l ON l.BUKRS = h.BUKRS AND l.EBELN = h.EBELN AND l.EBELP = h.EBELP WHERE h.VGABE = '1' AND l.BUKRS = ${lit(args.company)} AND l.CATEGORY = ${lit(category)} AND SUBSTR(h.BUDAT, 1, 6) = ${lit(periodCode)} LIMIT ${rowCap + 1}`,
        ['ebeln', 'ebelp', 'zekkn', 'gjahr', 'belnr', 'buzei', 'vgabe', 'ccy_doc', 'ccy_local', 'gr_doc', 'gr_local']));
      if (preRows.length > rowCap) throw new BlockedError('q2:row-cap', 'pre-exclusion reference exceeds the row cap');
      const [periodYear, periodMonth] = args.period.split('-').map(Number);
      const periodEnd = new Date(Date.UTC(periodYear, periodMonth, 0)).toISOString().slice(0, 10);
      const counted: any[] = await q('q2:counted', db.run(SELECT.from('jod.core.ReceivedEvents')
        .columns('amount_document', 'currency_document', 'amount_local', 'currency_local', 'posting_date')
        .where({ load_id: identity.load, company_code: args.company, posting_date: { between: `${args.period}-01`, and: periodEnd } }).limit(rowCap + 1)));
      if (counted.length > rowCap) throw new BlockedError('q2:row-cap', 'counted receipts exceed the row cap');
      const bases: Record<string, any> = {};
      let q2Bad = false;
      let q2Blocked = false;
      for (const basis of ['DOCUMENT', 'LOCAL'] as const) {
        const currency = basis === 'DOCUMENT' ? args.currency : companyCurrency;
        if (!currency) { bases[basis] = { status: 'BLOCKED', step: 'q2:company-currency' }; q2Blocked = true; continue; }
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
        const listedAppSum = sumDecimal(groupListed.map((l) => l.amountDocument));
        const expected = basis === 'DOCUMENT' ? subtractDecimal(preSum, listedAppSum) : preSum;
        const countedSum = sumDecimal(groupCounted.map((c) => basis === 'DOCUMENT' ? c.amount_document : c.amount_local));
        const moneyMatch = groupCounted.length === 0 ? null : compareDecimal(expected, countedSum) === 0;
        // Money residual detail (internal sums only; only the booleans/sign/counts below leave the
        // process). Same objects and rules as above, no re-derivation: source side is the same `pre`
        // rows, app side is the same `groupCounted`, listed side is the same `groupListed`.
        //   sourceListed   = source amount of the pre rows whose key is listed (the complement of
        //                    `post`, so sourceCounted is exactly the post-exclusion source sum)
        //   sourceCounted  = sourceTotalPre - sourceListed
        //   listedApplied  = the listed subtraction the basis rule actually applies (DOCUMENT:
        //                    listedAppSum; LOCAL: zero, its count-only rule -- a listed problem carries
        //                    no local leg, only amount_document)
        //   appVsSourceCounted = appCounted - sourceCounted (internal delta)
        //   listedVsSource     = listedApplied - sourceListed (internal delta)
        // countedMoneyMatch compares appCounted to sourceCounted (absent counted is never a match,
        // mirroring moneyMatch's null); listedMoneyMatch compares listedApplied to sourceListed
        // (equivalently expected to sourceCounted): expected = sourceCounted - listedVsSource, so
        // the residual taken as counted minus expected (appCounted - expected) splits into a counted
        // part (appVsSourceCounted) and a listed part (+listedVsSource): a false moneyMatch with
        // countedMoneyMatch true and listedMoneyMatch false is the listed leg, not the counted
        // receipts. residualSign/appOverCounted report the sign of appVsSourceCounted.
        // Per-receipt aggregates cover the listed receipts matched exactly once in pre (the `once`
        // population): each is paired with its sole source row, diff = applied listed amount minus
        // source amount (per receipt, applied is amountDocument on DOCUMENT and zero on LOCAL, as
        // above; an unparseable amount reads as zero, exactly as sumDecimal above treats it). The
        // VGABE bucket is the matched source row's vgabe; the current pre read is VGABE='1' only, so
        // vgabe2/other read 0 by construction until that read broadens.
        const sourceListedRows = pre.filter((r, i) => listedKeySet.has(preKeys[i]));
        const sourceListed = sumDecimal(sourceListedRows.map((r) => basis === 'DOCUMENT' ? r.gr_doc : r.gr_local));
        // Internal names for the sums above (never output): appTotal/appCounted are the same
        // countedSum, sourceTotalPre is the same preSum.
        const appTotal = countedSum;
        const sourceTotalPre = preSum;
        const appCounted = countedSum;
        const sourceCounted = subtractDecimal(sourceTotalPre, sourceListed);
        const listedApplied = basis === 'DOCUMENT' ? listedAppSum : ZERO;
        const appVsSourceCounted = subtractDecimal(appCounted, sourceCounted);
        const listedVsSource = subtractDecimal(listedApplied, sourceListed);
        const countedCmp = compareDecimal(appTotal, sourceCounted);
        const preByKey = new Map<string, any>();
        for (let i = 0; i < pre.length; i += 1) if (!preByKey.has(preKeys[i])) preByKey.set(preKeys[i], pre[i]);
        let receiptsWithAppAmount = 0;
        let receiptsWithZeroAppAmount = 0;
        const sumDiffBySign = { positive: 0, negative: 0, zero: 0 };
        const listedByVgabe = { vgabe1: 0, vgabe2: 0, other: 0 };
        const listedAppAmountNonzeroByVgabe = { vgabe1: 0, vgabe2: 0 };
        for (const l of groupListed) {
          if ((preCount.get(l.key) ?? 0) !== 1) continue;
          const applied = basis === 'DOCUMENT' ? tryDecimal(l.amountDocument) ?? ZERO : ZERO;
          const nonzero = applied.coefficient !== 0n;
          if (nonzero) receiptsWithAppAmount += 1; else receiptsWithZeroAppAmount += 1;
          const sourceRow = preByKey.get(l.key);
          const sourceAmt = tryDecimal(basis === 'DOCUMENT' ? sourceRow.gr_doc : sourceRow.gr_local) ?? ZERO;
          const diffCmp = compareDecimal(subtractDecimal(applied, sourceAmt), ZERO);
          if (diffCmp > 0) sumDiffBySign.positive += 1;
          else if (diffCmp < 0) sumDiffBySign.negative += 1;
          else sumDiffBySign.zero += 1;
          const vgabe = String(sourceRow.vgabe ?? '');
          if (vgabe === '1') { listedByVgabe.vgabe1 += 1; if (nonzero) listedAppAmountNonzeroByVgabe.vgabe1 += 1; }
          else if (vgabe === '2') { listedByVgabe.vgabe2 += 1; if (nonzero) listedAppAmountNonzeroByVgabe.vgabe2 += 1; }
          else listedByVgabe.other += 1;
        }
        const money = {
          countedMoneyMatch: groupCounted.length > 0 && compareDecimal(appVsSourceCounted, ZERO) === 0,
          listedMoneyMatch: compareDecimal(listedVsSource, ZERO) === 0,
          appOverCounted: countedCmp > 0,
          residualSign: countedCmp > 0 ? 'app_higher' : countedCmp < 0 ? 'source_higher' : 'equal',
          receiptsWithAppAmount, receiptsWithZeroAppAmount, sumDiffBySign,
          listedByVgabe, listedAppAmountNonzeroByVgabe,
        };
        const bad = missing > 0 || duplicated > 0 || moneyMatch === false || (moneyMatch === null && post > 0);
        if (bad) q2Bad = true;
        bases[basis] = {
          currency, pre: pre.length, listed: groupListed.length, post,
          preDuplicates: keyCounts(preKeys).duplicates, listedOnce: once, listedMissing: missing, listedDuplicated: duplicated,
          countedState: groupCounted.length === 0 ? 'absent' : 'present', moneyMatch, money,
        };
      }
      if (q2Blocked) noteBlocked('q2:company-currency');
      else if (q2Bad) noteMismatch('q2');
      result.sections.q2 = {
        status: q2Blocked ? 'BLOCKED' : q2Bad ? 'MISMATCH' : 'PASS',
        ...(q2Blocked ? { step: 'q2:company-currency' } : {}),
        company: args.company, period: args.period, category, bases,
      };
    } catch (error) {
      const step = error instanceof BlockedError ? error.step : 'q2';
      noteBlocked(step); result.sections.q2 = { status: 'BLOCKED', step, ...(error instanceof BlockedError ? { truncated: true } : {}) };
    }
  } else if (args.sections.includes('q2')) {
    const failed = needed.q2.find((n) => !probeOk[n]) ?? needed.q2[0];
    result.sections.q2 = { status: 'BLOCKED', step: `probe:${failed}` };
  }

  // Q4 minimal: Paid class counts (app vs oracle) and cross-year coverage, aggregate only.
  // Scope (stated explicitly): the EVENT month/period in the load year, on both sides -- app
  // `month` (YYYY-MM, String(7) in db/core-paid.cds) and oracle `PERIOD` (YYYYMM) filtered to the
  // same year in SQL. A FY2025 source item cleared in FY2026 is therefore out of scope on BOTH
  // sides and reported only in the cross-year counts, never as a false mismatch. Absent is kept
  // distinct from present-with-zero per class and per side: absent+absent is no coverage (BLOCKED),
  // an explicit oracle zero row against a missing app class is a MISMATCH. The old EXP_PAID
  // (docs/test-evidence/sql/65-paid.sql) computes only VENDOR_PAYMENT/DOWN_PAYMENT; classes it
  // does not compute (NON_CASH_21, UNCLASSIFIED) are coverage-unknown (`not_computed`), never
  // read as zero and never a count mismatch.
  if (args.sections.includes('q4') && probeOk.EXP_PAID) {
    try {
      const scope = 'event_month_in_load_year';
      const yearNum = Number(year);
      const prevYear = String(yearNum - 1).padStart(4, '0');
      const nextYear = String(yearNum + 1).padStart(4, '0');
      const appRows: any[] = await q('q4:app-in-year', db.run(SELECT.from('jod.core.PaidLines').columns('entry_class', 'source_year', 'month')
        .where({ load_id: identity.load, company_code: args.company, month: { between: `${year}-01`, and: `${year}-12` } }).limit(rowCap + 1)));
      if (appRows.length > rowCap) throw new BlockedError('q4:row-cap', 'in-year Paid lines exceed the row cap');
      const appBefore: any[] = await q('q4:app-cross-before', db.run(SELECT.from('jod.core.PaidLines').columns('month')
        .where({ load_id: identity.load, company_code: args.company, month: { between: '1000-01', and: `${prevYear}-12` } }).limit(rowCap + 1)));
      const appAfter: any[] = await q('q4:app-cross-after', db.run(SELECT.from('jod.core.PaidLines').columns('month')
        .where({ load_id: identity.load, company_code: args.company, month: { between: `${nextYear}-01`, and: '9999-12' } }).limit(rowCap + 1)));
      if (appBefore.length > rowCap || appAfter.length > rowCap) throw new BlockedError('q4:row-cap', 'cross-year Paid lines exceed the row cap');
      const oracleRows = await q('q4:oracle-in-year', selectRows(db,
        `SELECT PAY_CLASS AS pay_class, PERIOD AS period, EVENTS AS events FROM ${ref('EXP_PAID')} WHERE BUKRS = ${lit(args.company)} AND SUBSTR(PERIOD, 1, 4) = ${lit(year)} LIMIT ${rowCap + 1}`,
        ['pay_class', 'period', 'events']));
      if (oracleRows.length > rowCap) throw new BlockedError('q4:row-cap', 'in-year oracle Paid rows exceed the row cap');
      const oracleCrossYear = await q('q4:oracle-cross-year', selectCount(db,
        `SELECT COALESCE(SUM(EVENTS), 0) AS events FROM ${ref('EXP_PAID')} WHERE BUKRS = ${lit(args.company)} AND SUBSTR(PERIOD, 1, 4) <> ${lit(year)}`));
      const countBy = (rows: any[], get: (r: any) => string, value: (r: any) => number) => {
        const map = new Map<string, number>();
        for (const r of rows) map.set(get(r), (map.get(get(r)) ?? 0) + value(r));
        return Object.fromEntries([...map.entries()].sort());
      };
      const appClasses = countBy(appRows, (r) => String(r.entry_class), () => 1);
      const oracleClasses = countBy(oracleRows, (r) => String(r.pay_class), (r) => Number(r.events) || 0);
      const oracleByClass = new Map<string, { rows: number; events: number }>();
      for (const r of oracleRows) {
        const c = String(r.pay_class);
        const cur = oracleByClass.get(c) ?? { rows: 0, events: 0 };
        cur.rows += 1; cur.events += Number(r.events) || 0;
        oracleByClass.set(c, cur);
      }
      const oracleComputedClasses = ['VENDOR_PAYMENT', 'DOWN_PAYMENT']; // 65-paid.sql computes only these two
      const knownClasses = ['VENDOR_PAYMENT', 'DOWN_PAYMENT', 'NON_CASH_21', 'UNCLASSIFIED'];
      const allClasses = [...new Set([...knownClasses, ...Object.keys(appClasses), ...Object.keys(oracleClasses)])].sort();
      const perClass: Record<string, any> = {};
      const uncoveredAppClasses: string[] = [];
      let coveredMismatch = false;
      let coveredAbsentBoth = false;
      for (const c of allClasses) {
        const appPresent = c in appClasses;
        const oracleEntry = oracleByClass.get(c);
        const oraclePresent = oracleEntry !== undefined;
        const covered = oracleComputedClasses.includes(c) || oraclePresent;
        const appState = appPresent ? 'present' : 'absent';
        const oracleState = !oraclePresent
          ? (covered ? 'absent' : 'not_computed')
          : (oracleEntry.events === 0 ? 'present_zero' : 'present');
        perClass[c] = {
          appState, appCount: appClasses[c] ?? 0, oracleState, oracleCount: oracleEntry?.events ?? 0, covered,
        };
        if (covered) {
          if (!appPresent && !oraclePresent) coveredAbsentBoth = true;
          else if (!appPresent || !oraclePresent) coveredMismatch = true;
          else if (appClasses[c] !== oracleEntry!.events) coveredMismatch = true;
        } else if (appPresent) uncoveredAppClasses.push(c);
      }
      const classesMatch = !coveredMismatch && !coveredAbsentBoth;
      const appCrossYear = appBefore.length + appAfter.length;
      const appState = appRows.length ? 'present' : 'absent';
      const oracleState = oracleRows.length
        ? (oracleRows.reduce((n, r) => n + (Number(r.events) || 0), 0) === 0 ? 'present_zero' : 'present')
        : 'absent';
      const blocked = !coveredMismatch && coveredAbsentBoth;
      if (coveredMismatch) noteMismatch('q4');
      if (blocked) noteBlocked('q4:no-coverage');
      result.sections.q4 = {
        status: coveredMismatch ? 'MISMATCH' : blocked ? 'BLOCKED' : 'PASS',
        ...(blocked ? { step: 'q4:no-coverage' } : {}),
        company: args.company, year, scope, appState, oracleState,
        oracleCoverage: uncoveredAppClasses.length ? 'partial' : 'full',
        oracleComputedClasses, uncoveredAppClasses, perClass,
        appClasses, oracleClasses, classesMatch,
        appCrossYearEvents: appCrossYear, oracleCrossYearEvents: oracleCrossYear,
      };
    } catch (error) {
      const step = error instanceof BlockedError ? error.step : 'q4';
      noteBlocked(step); result.sections.q4 = { status: 'BLOCKED', step, ...(error instanceof BlockedError ? { truncated: true } : {}) };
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

      // Eligible population, exactly the app allocation's (srv/core-allocation.ts:219
      // buildAllocationFromLoad): document_category PO (BSTYP 'F') and item_state ACTIVE or
      // DELETED. The state is the ledger's own derivation (srv/po-ledger.ts:269): LOEKZ 'L' ->
      // DELETED, else MEMORY 'X' -> HELD, else LOEKZ 'S' -> BLOCKED, else FRGRL 'X' ->
      // UNRELEASED, else ACTIVE. Non-PO categories and HELD/BLOCKED/UNRELEASED lines are excluded
      // before counting; the filters are stated in the output population below.
      const headers: any[] = await q('q5:headers', db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'BSTYP', 'BEDAT', 'MEMORY', 'FRGRL')
        .where({ ...scoped, BUKRS: args.company, BSTYP: 'F' }).limit(rowCap + 1)));
      if (headers.length > rowCap) throw new BlockedError('q5:row-cap', 'PO headers exceed the row cap');
      const cohort = headers.filter((h) => String(h.BEDAT ?? '').startsWith(year) && String(h.BSTYP) === 'F');
      const headerByEbeln = new Map(cohort.map((h) => [String(h.EBELN), h]));
      const itemState = (item: any): string => {
        const loekz = String(item.LOEKZ ?? '');
        const header = headerByEbeln.get(String(item.EBELN));
        return loekz === 'L' ? 'DELETED' : header?.MEMORY === 'X' ? 'HELD' : loekz === 'S' ? 'BLOCKED' : header?.FRGRL === 'X' ? 'UNRELEASED' : 'ACTIVE';
      };
      const fetchedItems: any[] = [];
      for (let at = 0; at < cohort.length; at += 500) {
        const block = cohort.slice(at, at + 500).map((h) => String(h.EBELN));
        const items: any[] = await q('q5:items', db.run(SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP', 'LOEKZ').where({ ...scoped, EBELN: { in: block } })));
        fetchedItems.push(...items);
      }
      const itemRows = fetchedItems.filter((item) => ['ACTIVE', 'DELETED'].includes(itemState(item)));
      const ineligibleLines = fetchedItems.length - itemRows.length;
      // Batch EKKN by distinct PO number (srv/core-allocation.ts:237-241), never by item slice:
      // a PO whose items straddle a slice would otherwise have every account row fetched twice.
      const accountRows: any[] = [];
      const documents = [...new Set(itemRows.map((r) => String(r.EBELN)))].sort();
      for (let at = 0; at < documents.length; at += 500) {
        const rows: any[] = await q('q5:accounts', db.run(SELECT.from('jod.raw.EKKN').columns('EBELN', 'EBELP', 'MENGE', 'VPROZ', 'NETWR')
          .where({ ...scoped, EBELN: { in: documents.slice(at, at + 500) } })));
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
        dpc, allocation: {
          company: args.company, lines: itemRows.length, ineligibleLines, byDistribution, reasons,
          population: { company: args.company, year, category: 'PO', bstyp: 'F', states: ['ACTIVE', 'DELETED'] },
        },
      };
    } catch (error) {
      const step = error instanceof BlockedError ? error.step : 'q5';
      noteBlocked(step); result.sections.q5 = { status: 'BLOCKED', step, ...(error instanceof BlockedError ? { truncated: true } : {}) };
    }
  }

  // Q6 (opt-in only; the default sections stay q3,q2,q4,q5 so default runs stay short): compare the
  // configured committed_build/open_build control aggregations against the app canonical unsigned-net
  // groups, per company/basis/currency, pre-cohort and post-cohort. The control side is read through
  // the same ControlSource the measures use: `configuredControls` over `cds.env.jod.load.controls`,
  // which is exactly `runConfig().controls` (srv/run-service.ts:15-22, esp. line 19) -- no relation
  // name is hardcoded here. Amounts stay in-process; output is company, basis names, counts and
  // booleans only, except the all-companies `diffs` entries, which also carry the currency code
  // itself as an allowed group key.
  if (args.sections.includes('q6') && probeOk.TR_LINE_EXP && probeOk.TR_LEDGER) {
    try {
      const { configuredControls } = await import('./controls.ts');
      const { plainRelation } = await import('./loader.ts');
      const { poLedger } = await import('../srv/po-ledger.ts');
      const maps = (cds as any).env?.jod?.load?.controls ?? {};
      const names = ['committed_build', 'open_build'] as const;
      const controlsInfo: Record<string, any> = {};
      for (const name of names) controlsInfo[name] = maps[name] ? { state: 'configured', configured: true } : { state: 'absent', configured: false };
      const missing = names.find((name) => !maps[name]);
      if (missing) {
        const step = `q6:${missing}`;
        noteBlocked(step);
        result.sections.q6 = { status: 'BLOCKED', step, company: args.company, year, controls: controlsInfo };
      } else {
        const source = configuredControls(maps);
        const ctx = { db, load_id: identity.load, year, client: identity.client, run_id: args.runId };
        const rowsByName: Record<string, any[]> = {};
        for (const name of names) {
          const rows: any[] = await q(`q6:${name}`, source.read(name, ctx));
          if (rows.length > rowCap) throw new BlockedError('q6:row-cap', 'control groups exceed the row cap');
          rowsByName[name] = rows;
          // Relation row count only (aggregate COUNT over the configured relation); the name and any
          // group key never leave the process.
          const relationRows = await q(`q6:${name}-rows`, selectCount(db, `SELECT COUNT(*) AS n FROM ${plainRelation(maps[name].relation)}`));
          controlsInfo[name] = {
            state: 'configured', configured: true, relationRows,
            distinctGroupKeys: rows.length,
            companyGroupKeys: rows.filter((r: any) => String(r.company_code) === args.company).length,
          };
        }
        // App canonical side: the read-only PO ledger for the load year (the same valued lines both
        // builds verify), aggregated as the unsigned build net -- see netBuildContributions. The cap is
        // checked after the read (neither `poLedger` nor `controlRows` above carries a SQL LIMIT for
        // these reads) and only `--timeout-ms` bounds the read itself, unlike the SQL-side
        // `limit(rowCap + 1)` bound used in Q3/Q4/Q5. `poLedger` has no company filter, so the read is
        // the same whole-year cohort the measures read (bounded by the kept load and the per-query
        // timeout); filter to the requested company first (the predicate netBuildContributions uses),
        // so the cap guards only the lines Q6 actually uses for this company.
        const ledger = await q('q6:ledger', poLedger(db, identity.load, year));
        const companyLines = (ledger.lines as Q6LedgerLine[]).filter((line) => String(line.company_code) === args.company);
        if (companyLines.length > rowCap) throw new BlockedError('q6:row-cap', 'PO ledger lines exceed the row cap');
        const appGroups = netBuildContributions(companyLines, args.company);
        const cohort = { year, category };
        const measures: Record<string, any> = {};
        let q6Bad = false;
        let q6NoCoverage = false;
        for (const [measure, name] of [['committed', 'committed_build'], ['open', 'open_build']] as const) {
          const controlGroups: Q6Group[] = rowsByName[name]
            .filter((r: any) => String(r.company_code) === args.company)
            .map((r: any) => ({
              company_code: args.company, basis: String(r.basis), currency: String(r.currency),
              count: Number(r.count), total: String(r.total),
              ...(r.category !== undefined ? { category: String(r.category) } : {}),
              ...(r.period !== undefined ? { period: String(r.period) } : {}),
            }));
          const preCohort = compareQ6Groups(controlGroups, appGroups, args.company);
          const postCohort = compareQ6Groups(controlGroups, appGroups, args.company, cohort);
          measures[measure] = { preCohort, postCohort };
          const summaries = [...Object.values(preCohort), ...Object.values(postCohort)];
          if (!summaries.length) q6NoCoverage = true;
          else if (summaries.some((s) => !s.countsEqual || !s.amountsEqual)) q6Bad = true;
        }
        // All-companies summary, additional to (and never changing) the requested company's
        // comparison above: the measures' build net checks cover every company, so a company other
        // than the requested one can be the diverging one while this company passes. Reuses the
        // control rows and ledger lines already read -- no extra DB reads, and the row cap above
        // still guards only the requested company's lines.
        const allControls = (name: string): Q6Group[] => rowsByName[name]
          .map((r: any) => ({
            company_code: String(r.company_code),
            basis: String(r.basis), currency: String(r.currency),
            count: Number(r.count), total: String(r.total),
            ...(r.category !== undefined ? { category: String(r.category) } : {}),
            ...(r.period !== undefined ? { period: String(r.period) } : {}),
          }));
        const companies = summarizeQ6Companies(
          { committed: allControls('committed_build'), open: allControls('open_build') },
          ledger.lines as Q6LedgerLine[],
          maxReportedCompanies,
        );
        // Line-level key counts for each reported mismatching company (same capped list, never for a
        // matching company): reference keys from TR_LINE_EXP -- the included population CTL_NET
        // (committed_build/open_build) counts, docs/runbooks/oracle-control-views.sql:12-18 over
        // TR_LEDGER WHERE EXCL_REASON IS NULL (docs/test-evidence/sql/40-line-exp.sql:19) --
        // restricted to the company and the load year (SUBSTR(DOC_DATE,1,4), the Q3 TR_LEDGER
        // precedent), against that company's poLedger lines already read. One capped, timed-out
        // SELECT per mismatching company; keys never leave the process, only the counts do. The
        // same bounded TR_LEDGER read (same company/year, below) also serves the app-only keys'
        // reference-reason split, so an appOnly-only divergence costs exactly one extra read and
        // a divergence with reference-only keys costs none at all.
        for (const entry of companies.first) {
          const referenceRows = await q('q6:linekeys-reference', selectRows(db,
            `SELECT EBELN AS ebeln, EBELP AS ebelp FROM ${ref('TR_LINE_EXP')} WHERE BUKRS = ${lit(entry.company)} AND SUBSTR(DOC_DATE, 1, 4) = ${lit(year)} LIMIT ${rowCap + 1}`,
            ['ebeln', 'ebelp']));
          if (referenceRows.length > rowCap) throw new BlockedError('q6:linekeys-row-cap', 'reference line keys exceed the row cap');
          const referenceLines: Q6ReferenceLine[] = referenceRows.map((r) => ({
            company_code: entry.company, ebeln: String(r.ebeln), ebelp: String(r.ebelp),
          }));
          let referenceReasons: Q6ReferenceReason[] = [];
          const prelim = compareQ6LineKeys(entry.company, ledger.lines as Q6LedgerLine[], referenceLines);
          if (prelim.referenceOnly > 0 || prelim.appOnly > 0) {
            const reasonRows = await q('q6:linekeys-reasons', selectRows(db,
              `SELECT EBELN AS ebeln, EBELP AS ebelp, EXCL_REASON AS excl_reason FROM ${ref('TR_LEDGER')} WHERE BUKRS = ${lit(entry.company)} AND SUBSTR(DOC_DATE, 1, 4) = ${lit(year)} LIMIT ${rowCap + 1}`,
              ['ebeln', 'ebelp', 'excl_reason']));
            if (reasonRows.length > rowCap) throw new BlockedError('q6:linekeys-row-cap', 'reference exclusion reasons exceed the row cap');
            referenceReasons = reasonRows.map((r) => ({
              company_code: entry.company, ebeln: String(r.ebeln), ebelp: String(r.ebelp),
              excl_reason: r.excl_reason === null || r.excl_reason === undefined ? null : String(r.excl_reason),
            }));
          }
          entry.lineKeys = compareQ6LineKeys(entry.company, ledger.lines as Q6LedgerLine[], referenceLines, referenceReasons);
        }
        if (q6NoCoverage) noteBlocked('q6:no-coverage');
        else if (q6Bad) noteMismatch('q6');
        result.sections.q6 = {
          status: q6NoCoverage ? 'BLOCKED' : q6Bad ? 'MISMATCH' : 'PASS',
          ...(q6NoCoverage ? { step: 'q6:no-coverage' } : {}),
          company: args.company, year, cohort, controls: controlsInfo, measures, companies,
        };
      }
    } catch (error) {
      const step = error instanceof BlockedError ? error.step : 'q6';
      noteBlocked(step); result.sections.q6 = { status: 'BLOCKED', step, ...(error instanceof BlockedError ? { truncated: true } : {}) };
    }
  } else if (args.sections.includes('q6')) {
    const failed = needed.q6.find((n) => !probeOk[n]) ?? needed.q6[0];
    result.sections.q6 = { status: 'BLOCKED', step: `probe:${failed}` };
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
  (cds as any).model = (cds as any).compile.for.nodejs(await (cds as any).load('*'));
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
