// Staged publish: check a CORE load against the source's control totals, keep it as a version,
// and move one pointer. A load that fails the check is recorded and can never go live.
//
// To wire a measure (a lowercase name of at most 20 characters, e.g. 'paid'):
//   1. Build its CORE table from RAW, one load at a time (srv/core-<measure>.ts).
//   2. stageMeasure(db, '<measure>', load_id, expected, totals): `expected` is the source system's own
//      control totals; `totals(load)` works out the same groups from the CORE rows.
//   3. publishMeasure(db, '<measure>', version) takes a checked version live; rollbackMeasure goes one back and
//      republishOn undoes that.
//   4. Reads: in the measure's service, scopeReads(this, '<measure>', '<Entity>') (scoped-service.ts) limits
//      every read to the caller's companies and the live version and writes the audit row. For anything
//      else, chosenCompanies (scope.ts) and liveVersion (summary.ts) give the companies and the version,
//      limit() puts them on a query, and a read that pages also calls checkVersion (summary.ts).
//   5. Export: annotate the service entity and call exportRows (export.ts); its header says how.
//   Mark the measure's MART view `@jod.measure: '<measure>'` (as db/mart.cds does for InvoiceLines), or give
//   the entity the `measure` column of a shared table: version numbers are counted per measure, so reads and
//   exports refuse a source that cannot be shown to hold only this measure's rows (srv/measure-source.ts).
// Invoiced does this through stageInvoiced, publishInvoiced and rollbackInvoiced at the end of this file.
import cds from '@sap/cds';
import { stageEurLines } from './eur-stage.ts';
import { controlTotals, sameAmount, type ControlTotal, type InvoiceRow } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { COMMITTED_FIELDS, PERIOD_FIELDS, reconcileRow, type ControlAdjustment, type ControlFields, type PeriodMode } from './measures/reconcile.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { adjustExpected, persistMeasureExceptions, withMarkers, type MeasureException } from './measure-exceptions.ts';

const VERSIONS = 'jod.mart.Versions';
const ACTIVE = 'jod.mart.Active';
const HISTORY = 'jod.mart.ActiveHistory';

export interface Staged { version: number; status: 'checked' | 'failed'; problem: string }
export type PublishGuard = (tx: any, batch: Record<string, any>, active: Record<string, any> | null) => Promise<void>;

const group = (c: ControlTotal) => `${c.company_code} ${c.period} ${c.basis} ${c.currency}`;

// Empty text means the totals match. The message names the groups, never the amounts.
// A group may also match after the listed rows of that group are taken out (srv/measures/reconcile.ts).
// `emptyExplained` allows no source totals at all when the listed rows explain the emptiness
// (every PO line of the population was listed): only marker rows may then be on the actual side.
function differences(actual: ControlTotal[], expected: ControlTotal[], adjustments: ControlAdjustment[] = [], mode: PeriodMode = 'month',
  emptyExplained = false, fields: ControlFields = PERIOD_FIELDS): string {
  if (!expected.length) {
    if (!emptyExplained) return 'No control totals from the source';
    const real = actual.filter((c) => !isMarker(c));
    return real.length ? `Control totals differ: ${real.map(group).sort().join('; ')}`.slice(0, 500) : '';
  }
  const wanted = new Map(expected.map((c) => [group(c), c]));
  if (wanted.size !== expected.length) return 'The source repeats a control total';
  const found = new Map(actual.map((c) => [group(c), c]));
  const wrong = [...new Set([...found.keys(), ...wanted.keys()])].filter((key) =>
    reconcileRow(found.get(key), wanted.get(key), adjustments, mode, fields) === 'none');
  return wrong.length ? `Control totals differ: ${wrong.sort().join('; ')}`.slice(0, 500) : '';
}

// Marker rows are count-only controls exchanged on both sides (currency XXX, zero total): they
// describe a counted population, not a valued group. One recognition, with why each basis exists:
// - UNVALUED: a listed line with no known currency group (period, ALL, build and progress shapes);
// - AGEING: commitment ageing's included / outside-window line count (ALL shape);
// - COVERAGE: PO counts' and down-payment chains' per-company coverage count (ALL shape).
// A marker is count-only: a real group that happens to use one of these bases (a valued AGEING
// amount, a COVERAGE row with money) is not a marker.
const MARKER_BASES = new Set(['UNVALUED', 'AGEING', 'COVERAGE']);
const isMarker = (c: { basis?: string; currency?: string; total?: string }): boolean =>
  MARKER_BASES.has(String(c.basis)) && String(c.currency) === 'XXX' && sameAmount(String(c.total ?? '0'), '0');

// For the log, not for the screen: the stored problem text names the groups (and is cut at 500 characters), so it cannot say whether the
// rows or only the amounts differ. This says it per group with line counts only, never amounts: "lines app/source", "amount only",
// "only in app" or "only in source". It is how a mismatch of many groups is told apart (a few missing events, or a rate or rounding rule).
export function differenceHints(actual: ControlTotal[], expected: ControlTotal[], limit = 60): string[] {
  const found = new Map(actual.map((c) => [group(c), c]));
  const wanted = new Map(expected.map((c) => [group(c), c]));
  const hints: string[] = [];
  for (const key of [...new Set([...found.keys(), ...wanted.keys()])].sort()) {
    const a = found.get(key);
    const b = wanted.get(key);
    if (a && b && a.lines === b.lines && sameAmount(a.total, b.total)) continue;
    hints.push(`${key}: ${!a ? 'only in source' : !b ? 'only in app' : a.lines !== b.lines ? `lines ${a.lines}/${b.lines}` : 'amount only'}`);
  }
  if (hints.length > limit) return [...hints.slice(0, limit), `and ${hints.length - limit} more`];
  return hints;
}

// Companies and months the live version holds that the new one lacks. Names only, never amounts.
// A company or month that really leaves the scope is a reviewed code change, not a flag (design note 4, R1).
// On the live side the UNVALUED listed-line marker is discounted: it annotates a group and never claims one,
// so a leftover marker must not force a later version to keep its company/month (test/publish.test.js).
// On the new side it is kept: when every line of a company/month is listed, the marker is the only
// ControlTotals row that still stands for the group, and dropping it would refuse an all-listed
// publish (test/received-blank.test.js); a marker beside a valued group is harmless there.
// AGEING and COVERAGE are never discounted, because for commitment ageing / PO counts they can be the
// only ControlTotals row a company has: ignoring them would switch this guard off for those measures.
async function dropped(tx: any, measure: string, live: number, next: number): Promise<string[]> {
  const { SELECT } = (cds as any).ql;
  const rows = async (version: number): Promise<any[]> => tx.run(SELECT.from('jod.mart.ControlTotals')
    .columns('company_code', 'period', 'basis', 'currency', 'total').where({ measure, version }));
  const key = (c: any): string => `${c.company_code} ${c.period}`;
  const listedOnly = (c: any): boolean => isMarker(c) && String(c.basis) === 'UNVALUED';
  const held = new Set<string>((await rows(live)).filter((c) => !listedOnly(c)).map(key));
  const wanted = new Set<string>((await rows(next)).map(key));
  return [...held].filter((group) => !wanted.has(group)).sort();
}

export interface StageOptions {
  /** Listed rows taken out of the source groups when the direct total does not match (§12 D2). */
  adjustments?: ControlAdjustment[];
  /** How the staged groups are keyed: by month, or one ALL group. */
  mode?: PeriodMode;
  /** Which listed-row contribution reconciles the groups (default: the unsigned net). */
  fields?: ControlFields;
  /** True when the listed rows explain an empty valued ledger, so no source totals may legitimately be left. */
  empty_explained?: boolean;
}

// `expected` is the source system's own totals for the load, never totals derived from the rows here.
export async function stageMeasure(
  db: any, measure: string, load_id: string, expected: ControlTotal[],
  totals: (load: Record<string, any>) => Promise<ControlTotal[]>,
  options: StageOptions = {},
): Promise<Staged> {
  const { SELECT, INSERT } = (cds as any).ql;
  // HANA would reject a longer name than the column holds; SQLite would not notice.
  if (!/^[a-z][a-z0-9-]{0,19}$/.test(measure)) throw new Error('A measure name is lowercase and at most 20 characters');
  // ControlTotals.basis is a String(8) column (db/mart.cds): HANA would reject a longer value, SQLite would not.
  const checkBasis = (rows: ControlTotal[]): void => {
    for (const row of rows) {
      if (String(row.basis).length > 8) {
        throw new Error(`A ${measure} control total basis is at most 8 characters: '${row.basis}'`);
      }
    }
  };
  checkBasis(expected);
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const [alreadyStaged] = await db.run(SELECT.from(VERSIONS).columns('version').where({ measure, load_id }));
  if (alreadyStaged) throw new Error('Load has already been staged');
  const actual = await totals(load);
  checkBasis(actual);
  const problem = differences(actual, expected, options.adjustments, options.mode, options.empty_explained === true, options.fields);
  const status = problem ? 'failed' : 'checked';
  if (problem && expected.length) {
    const hints = differenceHints(actual, expected);
    (cds as any).log('publish').warn(`${measure} control totals differ in ${hints.length} groups: ${hints.join('; ')}`);
  }

  return db.tx(async (tx: any) => {
    const [duplicate] = await tx.run(SELECT.from(VERSIONS).columns('version').where({ measure, load_id }));
    if (duplicate) throw new Error('Load has already been staged');
    const earlier = await tx.run(SELECT.from(VERSIONS).columns('version').where({ measure }));
    const version = Math.max(0, ...earlier.map((v: any) => v.version)) + 1;
    await tx.run(INSERT.into(VERSIONS).entries({ measure, version, load_id, status, problem, staged_at: new Date().toISOString() }));
    if (actual.length) {
      // The fields are named one by one, so nothing a measure adds to a row can change whose control it is.
      await tx.run(INSERT.into('jod.mart.ControlTotals').entries(actual.map((c) => ({
        company_code: c.company_code, period: c.period, basis: c.basis, currency: c.currency,
        lines: c.lines, total: c.total, measure, version,
      }))));
    }
    return { version, status, problem };
  });
}

export async function activeVersion(db: any, measure = 'invoiced'): Promise<number | null> {
  const { SELECT } = (cds as any).ql;
  const [active] = await db.run(SELECT.from(ACTIVE).where({ measure }));
  return active?.version ?? null;
}

// The versions the live pointer has been on, oldest first, ending with the live one: a publish pushes, a rollback pops.
// A pointer from before the history existed has no rows, so what Active says stands in for them.
async function lineage(tx: any, active: any): Promise<number[]> {
  const { SELECT } = (cds as any).ql;
  const moves = await tx.run(SELECT.from(HISTORY).where({ measure: active.measure }).orderBy('seq'));
  if (!moves.length) return [active.previous, active.version].filter((v) => v != null);
  const stack: number[] = [];
  for (const m of moves) m.action === 'published' ? stack.push(m.version) : stack.pop();
  return stack;
}

// One row changes, and only if it still says what we read: readers see the old version or the new one.
// The move and its history row are written together; `previous` is the next step back after the move.
async function move(tx: any, active: any, to: number, action: 'published' | 'rolled-back'): Promise<void> {
  const { SELECT, UPDATE, INSERT } = (cds as any).ql;
  const before = await lineage(tx, active);
  const after = action === 'published' ? [...before, to] : before.slice(0, -1);
  const changed = await tx.run(UPDATE(ACTIVE)
    .set({ version: to, previous: after.at(-2) ?? null, changed_at: new Date().toISOString() })
    .where({ measure: active.measure, version: active.version,
      // Rollback must still be one step back from the same pair at the write, not just at the read.
      ...(action === 'rolled-back' ? { previous: active.previous } : {}),
    }));
  if (changed !== 1) throw new Error('The live version changed meanwhile');
  const [{ last }] = await tx.run(SELECT.from(HISTORY).columns('max(seq) as last').where({ measure: active.measure }));
  const at = new Date().toISOString();
  const rows: { action: string; version: number }[] = !last && before.length ? before.map((version) => ({ action: 'published', version })) : [];
  rows.push({ action, version: to });
  await tx.run(INSERT.into(HISTORY).entries(rows.map((row, i) => ({ measure: active.measure, seq: (last ?? 0) + i + 1, at, ...row }))));
}

export async function publishMeasure(db: any, measure: string, version: number, guard?: PublishGuard): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  await db.tx(async (tx: any) => {
    const [batch] = await tx.run(SELECT.from(VERSIONS).where({ measure, version }));
    if (batch?.status !== 'checked') throw new Error('Only a checked version can go live');
    const [active] = await tx.run(SELECT.from(ACTIVE).where({ measure }));
    await guard?.(tx, batch, active ?? null);
    if (!active) {
      const at = new Date().toISOString();
      await tx.run(INSERT.into(ACTIVE).entries({ measure, version, previous: null, changed_at: at }));
      await tx.run(INSERT.into(HISTORY).entries({ measure, seq: 1, version, action: 'published', at }));
      return;
    }
    if (version <= active.version) throw new Error('Only a newer version can be published; use rollback to go back');
    const missing = await dropped(tx, measure, active.version, version);
    if (missing.length) throw new Error(`Version drops published company and month groups: ${missing.join('; ')}`.slice(0, 500));
    await move(tx, active, version, 'published');
  });
}

// Data-only: moves the pointer one step back, on the caller's transaction, so a caller (the admin rollback) can write
// its audit row in the same change. Repeatable while there is something left to go back to. Nothing is deleted.
export async function rollbackOn(
  tx: any, measure: string, expected?: { live: number; target: number },
): Promise<{ from: number; to: number }> {
  const { SELECT } = (cds as any).ql;
  const [active] = await tx.run(SELECT.from(ACTIVE).where({ measure }));
  if (!active?.previous) throw new Error('No previous version to go back to');
  if (expected && (active.version !== expected.live || active.previous !== expected.target)) {
    throw new Error('The live version or rollback target changed meanwhile');
  }
  await move(tx, active, active.previous, 'rolled-back');
  return { from: active.version, to: active.previous };
}

// The versions rollbacks have left and nothing has replaced, the next one to publish again last. Publishing any other
// version clears them.
export async function rolledBack(tx: any, measure: string): Promise<number[]> {
  const { SELECT } = (cds as any).ql;
  const moves = await tx.run(SELECT.from(HISTORY).where({ measure }).orderBy('seq'));
  const stack: number[] = [];
  let left: number[] = [];
  for (const m of moves) {
    if (m.action !== 'published') { left.push(stack.pop()!); continue; }
    if (left.at(-1) === m.version) left.pop(); else left = [];
    stack.push(m.version);
  }
  return left;
}

// Undoes one rollback, on the caller's transaction: the pointer goes back to the version the last rollback left. It was
// live over this very version before, so it passed the publish checks already; no other version can be reached here.
export async function republishOn(
  tx: any, measure: string, expected: { live: number; target: number },
): Promise<{ from: number; to: number }> {
  const { SELECT } = (cds as any).ql;
  const [active] = await tx.run(SELECT.from(ACTIVE).where({ measure }));
  const next = (await rolledBack(tx, measure)).at(-1);
  if (!active || next === undefined) throw new Error('No rolled-back version to publish again');
  if (active.version !== expected.live || next !== expected.target) {
    throw new Error('The live version or rolled-back version changed meanwhile');
  }
  await move(tx, active, next, 'published');
  return { from: active.version, to: next };
}

export async function rollbackMeasure(db: any, measure: string): Promise<number> {
  return (await db.tx((tx: any) => rollbackOn(tx, measure))).to;
}

// The versions a rollback can reach, nearest first. How many steps an admin is offered is their rule, not this one's.
export async function rollbackChain(db: any, measure: string): Promise<number[]> {
  const { SELECT } = (cds as any).ql;
  const [active] = await db.run(SELECT.from(ACTIVE).where({ measure }));
  return active ? (await lineage(db, active)).slice(0, -1).reverse() : [];
}

// Invoiced: the totals come from its CORE lines, in each company's own currency decimals.
export interface InvoicedStageOptions {
  run_id?: string;
  exceptions?: MeasureException[];
}
export const stageInvoicedEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'invoiced', version, load_id, table: 'jod.core.InvoiceLines',
    local: 'net_local', document: 'net_document' });
export async function stageInvoiced(db: any, load_id: string, expected: ControlTotal[], options: InvoicedStageOptions = {}): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const exceptions = options.exceptions ?? [];
  await persistMeasureExceptions(db, { run_id: options.run_id, load_id, measure: 'invoiced' }, exceptions);
  // Markers on both sides would let an all-listed batch with no independent source totals look checked.
  if (!expected.length && exceptions.length) throw new Error('No Invoiced control totals from the source: the listed rows cannot certify an empty population');
  const adjusted = withMarkers(adjustExpected(expected, exceptions, 'total'), exceptions, 'total');
  const staged = await stageMeasure(db, 'invoiced', load_id, adjusted, async (load) => {
    const stored = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
    // The control totals are of the invoice rows alone: not the load, the supplier or the EUR side of a line.
    const rows: InvoiceRow[] = stored.map((line: Record<string, unknown>) => Object.fromEntries(Object.entries(line)
      .filter(([name]) => !['load_id', 'supplier_key', 'document_type'].includes(name) && !name.startsWith('eur_'))) as unknown as InvoiceRow);
    const companies = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client }));
    const decimals = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
    // The same raw CURRDEC and completeness the build read: a null stays null (never Number(null) = 0),
    // and a missing TCURX row is only defaulted when this load's extract is known complete.
    const totals = controlTotals(rows, {
      // Same rule as the build: a SAP blank (all spaces too) is an absent company currency, never a code.
      company_currencies: Object.fromEntries(companies.map((r: any) => [r.BUKRS, sapBlank(r.WAERS) ? '' : String(r.WAERS).trim()])),
      currency_decimals: Object.fromEntries(decimals.map((r: any) => [r.CURRKEY, r.CURRDEC == null ? null : Number(r.CURRDEC)])),
      tcurx_complete: await tcurxCompleteForLoad(db, load_id),
    });
    return withMarkers(totals, exceptions, 'total');
  });
  await stageInvoicedEur(db, staged.version, load_id);
  return staged;
}
export const publishInvoiced = (db: any, version: number): Promise<void> => publishMeasure(db, 'invoiced', version);
export const rollbackInvoiced = (db: any): Promise<number> => rollbackMeasure(db, 'invoiced');

// Committed uses the shared publication pointer and checks its CORE rows by document month and currency.
// `listed` carries the rows the ledger left out (F5): their exact contributions let a source group that still
// holds them match after they are taken out, and count-only markers are exchanged on both sides.
export interface ListedStageOptions {
  adjustments?: ControlAdjustment[];
  /** Marker rows of the period shape (UNVALUED/XXX, count only), exchanged on both sides. */
  markers?: Array<Record<string, any>>;
  /** True when every PO line of the population was listed: an empty source control set is then explained. */
  empty_explained?: boolean;
}
export const stageCommittedEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'committed', version, load_id, table: 'jod.core.CommittedLines',
    local: 'amount_local', document: 'amount_document' });
export async function stageCommitted(db: any, load_id: string, expected: ControlTotal[], listed: ListedStageOptions = {}): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const markers = (listed.markers ?? []) as ControlTotal[];
  const staged = await stageMeasure(db, 'committed', load_id, [...expected, ...markers], async () => {
    const rows = await db.run(SELECT.from('jod.core.CommittedLines').where({ load_id }));
    const coverage = await db.run(SELECT.from('jod.core.CommittedCoverage').where({ load_id }));
    const totals = new Map<string, any>();
    for (const row of rows) for (const [basis, amount, currency] of [
      ['DOCUMENT', row.amount_document, row.currency_document], ['LOCAL', row.amount_local, row.currency_local],
    ]) {
      const period = String(row.document_date).slice(0, 7);
      const key = [row.company_code, period, basis, currency].join('\0');
      const found = totals.get(key) ?? { company_code: row.company_code, period, basis, currency, lines: 0, total: '0' };
      found.lines += 1;
      found.total = toFixedDecimal(addDecimal(parseDecimal(found.total), parseDecimal(String(amount))), 6);
      totals.set(key, found);
    }
    for (const group of coverage) if (group.eligible_lines === 0) {
      const key = [group.company_code, group.period, group.basis, group.currency].join('\0');
      if (!totals.has(key)) totals.set(key, { company_code: group.company_code, period: group.period,
        basis: group.basis, currency: group.currency, lines: 0, total: '0' });
    }
    for (const marker of markers) {
      const key = [marker.company_code, marker.period, marker.basis, marker.currency].join('\0');
      if (!totals.has(key)) totals.set(key, marker);
    }
    return [...totals.values()];
  }, { adjustments: listed.adjustments, mode: 'month', fields: COMMITTED_FIELDS, empty_explained: listed.empty_explained });
  await stageCommittedEur(db, staged.version, load_id);
  return staged;
}
