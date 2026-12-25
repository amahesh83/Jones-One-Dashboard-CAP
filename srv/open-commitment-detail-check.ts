// The conditions of docs/drill-down-pilot-contract.md: may the published order lines of one company be shown under
// one Open Commitment group? An equal total is not enough (a missing line and a missing return of the same size leave
// it unchanged).
//
// - `failedCondition`: P1 to P5, on every request. The number of reads is fixed, every read is limited to the one
//   company, and the database counts and adds.
// - `proveLines`: P6 to P8, every line against its own date, its own order and the shared calculation from RAW. It
//   takes long on a large company, so `proofFor` runs it once for a published pair, outside the request, and keeps
//   only the outcome (contract section 2.1).
//
// The caller reads both live versions once and passes them in: nothing here looks up "the live one" again.
import { COLUMN } from './eur.ts';
import type { RateType } from './group-currency.ts';
import cds from '@sap/cds';
import { AGEING_SETTINGS } from '../load/run-now.ts';
import {
  ageingBandNames, ageOfLine, commitmentAgeBucket, openOfLine, outsideWindow,
} from './measures/commitmentAgeing.ts';
import { addDecimal, compareDecimal, parseDecimal } from './measures/decimal.ts';
import { PO_CATEGORY, poLedgerLines, type LineKey, type LineLedger } from './po-ledger.ts';
import { loadYearFor } from './problem-values.ts';

export type Condition = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8';

export interface PublishedPair {
  company_code: string;
  open: { version: number; load_id: string };
  /** Null when Commitment Ageing is not published for the selection. */
  ageing: { version: number; load_id: string } | null;
}

export interface ClickedGroup extends PublishedPair {
  /** Set when the figure was asked for in EUR: the rate type it is read at. */
  eur?: RateType;
  basis: 'DOCUMENT' | 'LOCAL';
  currency: string;
  category: string;
}

const LINES = 'jod.core.CommitmentAgeingLines';

interface RawKey { load_id: string; source: string; MANDT: string }

export class ProofStopped extends Error {}

const amount = (value: unknown) => parseDecimal(String(value));
const same = (left: unknown, right: unknown) => compareDecimal(amount(left), amount(right)) === 0;
const day = (value: unknown) => String(value).slice(0, 10);
// A date the calendar does not have (30 February) is read as a later day by the arithmetic, so it is refused by name.
const realDate = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
// A driver may answer a Boolean as false, 0 or their text; anything else does not prove the list is whole.
const NOT_CUT: unknown[] = [false, 0, '0', 'false'];
const count = () => ({ func: 'count', args: [{ val: 1 }], as: 'lines' });
const aggregate = (func: string, column: string, as: string) => ({ func, args: [{ ref: ['l', column] }], as });

/**
 * The first of P1 to P5 that does not hold, or `null` when all do. No rows may be shown for anything but `null`
 * together with a valid passed proof (`proofFor`).
 */
export async function failedCondition(db: any, group: ClickedGroup): Promise<Condition | null> {
  const { SELECT } = (cds as any).ql;
  const { company_code, basis, currency, category, open, ageing } = group;
  if (!ageing || ageing.load_id !== open.load_id) return 'P1';
  const load_id = ageing.load_id;

  const [coverage] = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .where({ version: ageing.version, company_code }));
  if (!coverage || Number(coverage.lines_outside_window) !== 0 || !NOT_CUT.includes(coverage.lines_truncated)) return 'P2';

  const [stored] = await db.run(SELECT.from(LINES).columns(count()).where({ load_id, company_code }));
  if (Number(stored.lines) !== Number(coverage.included_lines)) return 'P3';
  if (group.eur) return failedInEur(db, group, group.eur);

  const [currencyColumn, amountColumn] = basis === 'LOCAL'
    ? ['currency_local', 'open_local'] : ['currency_document', 'open_document'];
  const [bands, published, parent] = await Promise.all([
    db.run(SELECT.from(LINES)
      .columns('bucket', count(), { func: 'sum', args: [{ ref: [amountColumn] }], as: 'total' })
      .where({ load_id, company_code, [currencyColumn]: currency, category }).groupBy('bucket')),
    db.run(SELECT.from('jod.mart.CommitmentAgeingGroups')
      .where({ version: ageing.version, basis, company_code, currency, category })),
    db.run(SELECT.from('jod.mart.OpenCommitmentGroups')
      .where({ version: open.version, basis, company_code, currency, category })),
  ]);
  const byBand = new Map<string, any>(published.map((row: any) => [row.bucket, row]));
  if (bands.length !== byBand.size || bands.some((band: any) => {
    const row = byBand.get(band.bucket);
    return !row || Number(row.lines) !== Number(band.lines) || !same(row.open_commitment, band.total);
  })) return 'P4';

  // With no band at all this is the real zero: P4 has shown there is no line either, and the group must say zero.
  const total = published.reduce((sum: any, row: any) => addDecimal(sum, amount(row.open_commitment)), amount(0));
  if (!parent.length || compareDecimal(total, amount(parent[0].open_commitment)) !== 0) return 'P5';
  return null;
}

// P4 and P5 in EUR: the lines of the company and category against the published age bands, and these against the
// published Open Commitment figure.
async function failedInEur(db: any, group: ClickedGroup, rate_type: RateType): Promise<Condition | null> {
  const { SELECT } = (cds as any).ql;
  const { company_code, category, open, ageing } = group;
  const load_id = ageing!.load_id;
  const column = COLUMN[rate_type];
  const [bands, published, [parent]] = await Promise.all([
    db.run(SELECT.from(LINES).columns('bucket', count(), { func: 'count', args: [{ ref: [column] }], as: 'converted' },
      { func: 'sum', args: [{ ref: [column] }], as: 'total' }).where({ load_id, company_code, category }).groupBy('bucket')),
    db.run(SELECT.from('jod.core.CommitmentAgeingGroupsEur').where({ load_id, company_code, category, rate_type })),
    db.run(SELECT.from('jod.core.OpenCommitmentGroupsEur').where({ load_id: open.load_id, company_code, category, rate_type })),
  ]);
  const agree = (row: any, lines: number, without: number, total: unknown) => Number(row.lines) === lines
    && Number(row.lines_without_rate) === without && same(row.open_commitment ?? 0, total ?? 0);
  const byBand = new Map<string, any>(published.map((row: any) => [row.bucket, row]));
  if (bands.length !== byBand.size || bands.some((band: any) => !byBand.has(band.bucket)
    || !agree(byBand.get(band.bucket), Number(band.lines), Number(band.lines) - Number(band.converted), band.total))) return 'P4';

  // The Open Commitment figure also counts the lines with nothing left open, so only the amounts are compared.
  const total = published.reduce((sum: any, row: any) => addDecimal(sum, amount(row.open_commitment ?? 0)), amount(0));
  return parent && compareDecimal(total, amount(parent.open_commitment ?? 0)) === 0 ? null : 'P5';
}

// The kept results, in the memory of this program only: a new version of it, and so a changed rule, starts with none.
// Nothing kept or logged holds an order number or an amount. Times are PROPOSED in the contract.
const PASSED_FOR = 24 * 3_600_000;
const TIME_LIMIT = 10 * 60_000;
const RETRY_AFTER = 10 * 60_000;
const KEPT = 200;

export type Outcome = 'RUNNING' | 'PASSED' | 'FAILED' | 'NOT_FINISHED';

interface Run { outcome: Outcome; failed: ProofResult['failed']; ended: number; done: Promise<void> }

export interface Proof {
  /** As it stands now. Only `PASSED` allows rows, "no match" or `NO_ROWS`; ask again just before answering. */
  outcome: () => Outcome;
  /** Settles when this run ends, however it ends. */
  done: Promise<void>;
  /** A page found another amount than the stored one, or a line the ledger refuses: the result is "failed" from now. */
  contradict: () => void;
}

const runs = new Map<string, Run>();
let queue: Promise<unknown> = Promise.resolve();

const expired = (run: Run) => run.outcome !== 'RUNNING'
  && Date.now() - run.ended >= (run.outcome === 'NOT_FINISHED' ? RETRY_AFTER : PASSED_FOR);

/** Forget every result. For tests. */
export function forgetProofs(): void { runs.clear(); }

/**
 * The proof of P6 to P8 for one company of one published pair: the kept one, the one running, or a new one, which
 * starts after the proofs already waiting. The key holds both versions, the load, when it was loaded and the whole
 * coverage row, so anything else needs a new proof. Call it only after the access and version checks.
 */
export async function proofFor(db: any, pair: PublishedPair & { ageing: { version: number; load_id: string } },
  options: ProofOptions & { timeLimit?: number } = {}): Promise<Proof> {
  const { SELECT } = (cds as any).ql;
  const { company_code, open, ageing } = pair;
  // In a transaction of their own: a request that asked must hold no connection while it waits for the proof.
  const [[load], [coverage]] = await db.tx((tx: any) => Promise.all([
    tx.run(SELECT.from('jod.raw.Loads').where({ load_id: ageing.load_id })),
    tx.run(SELECT.from('jod.mart.CommitmentAgeingCoverage').where({ version: ageing.version, company_code })),
  ]));
  const key = JSON.stringify([ageing.load_id, open.version, ageing.version, company_code, load?.loaded_at,
    Object.entries(coverage ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))]);
  // Nothing is awaited from here to the new entry, so two requests at once start one proof.
  let run = runs.get(key);
  if (!run || expired(run)) {
    run = { outcome: 'RUNNING', failed: null, ended: 0, done: Promise.resolve() };
    runs.delete(key);
    runs.set(key, run);
    for (const [other, old] of runs) {
      if (runs.size <= KEPT) break;
      if (old.outcome !== 'RUNNING') runs.delete(other);
    }
    const started = run;
    const turn = queue.then(() => finish(db, pair, started, { ...options, keyed: { load, coverage } }));
    queue = turn;
    started.done = turn;
  }
  const own = run;
  return {
    // A run that is no longer the kept one (forgotten, or replaced) proves nothing.
    outcome: () => (runs.get(key) !== own || expired(own) ? 'NOT_FINISHED' : own.outcome),
    done: own.done,
    contradict: () => { own.outcome = 'FAILED'; own.failed = 'P8'; own.ended = Date.now(); },
  };
}

// One run, outside the request that asked for it, with a time limit. A run over the limit is told to stop, and what
// it finds later is not used. It never throws: the next proof waits on it.
async function finish(db: any, pair: PublishedPair, run: Run, options: ProofOptions & { timeLimit?: number }): Promise<void> {
  const began = Date.now();
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  let lines = 0;
  let trouble = '';
  try {
    const allowed = options.timeLimit ?? TIME_LIMIT;
    // By the clock too: a busy program can reach the next batch before the timer is served.
    const work = proveLines(db, pair, { ...options, stopped: () => over || Date.now() - began >= allowed });
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { over = true; reject(new ProofStopped()); }, allowed);
      timer.unref?.();
    });
    const result = await Promise.race([work, limit]);
    lines = result.lines;
    // A contradiction found while this ran stands.
    if (run.outcome === 'RUNNING') {
      run.outcome = result.failed ? 'FAILED' : 'PASSED';
      run.failed = result.failed;
    }
  } catch (error) {
    // Only the code: a database message can carry stored values.
    trouble = error instanceof ProofStopped ? 'time limit' : String((error as any)?.code ?? 'error');
    if (run.outcome === 'RUNNING') run.outcome = 'NOT_FINISHED';
  } finally {
    clearTimeout(timer);
    run.ended = Date.now();
    cds.log('drill-down').info(`line proof: company ${pair.company_code} ${run.outcome}`
      + `${run.failed ? ` ${run.failed}` : ''}${trouble ? ` (${trouble})` : ''}, ${lines} lines, ${Date.now() - began} ms`);
  }
}

// P6 and P7: the first that does not hold, or `null`.
async function datesAndOrders(db: any, rawKey: RawKey, load_id: string, company_code: string, coverage: any) {
  const { SELECT } = (cds as any).ql;
  const [company] = await db.run(SELECT.from('jod.raw.T001').where({ ...rawKey, BUKRS: company_code }));
  const kinds = await db.run(lineKinds(rawKey, load_id, company_code));

  const names = ageingBandNames(AGEING_SETTINGS.bucket_upper_days);
  const window = { ...AGEING_SETTINGS, max_lookback_days: Number(coverage.max_lookback_days) };
  const agedRight = (kind: any) => {
    const age = ageOfLine(day(kind.document_date), day(coverage.business_date));
    return realDate(day(kind.document_date)) && Number(kind.age_days) === age && !outsideWindow(age, window)
      && kind.bucket === commitmentAgeBucket(age, window, names);
  };
  if (coverage.metric_revision !== AGEING_SETTINGS.metric_revision || !kinds.every(agedRight)) return 'P6';

  const matchesOrder = (kind: any) => Number(kind.orders) === Number(kind.lines)
    && Number(kind.items) === Number(kind.lines)
    && kind.BUKRS === company_code
    && String(kind.BEDAT).trim() === day(kind.document_date).replaceAll('-', '')
    && kind.WAERS === kind.currency_document
    && PO_CATEGORY[kind.BSTYP] === kind.category
    && kind.currency_local === company?.WAERS
    && (kind.RETPO === 'X'
      ? Number(kind.document_high) <= 0 && Number(kind.local_high) <= 0
      : Number(kind.document_low) >= 0 && Number(kind.local_low) >= 0);
  return kinds.every(matchesOrder) ? null : 'P7';
}

/** At most this many order lines are read and compared at a time: the limit of `poLedgerLines`. */
const BATCH = 500;

export interface ProofOptions {
  batch?: number;
  historyLimit?: number;
  /** Asked before each batch: true ends the work, which is then unfinished. */
  stopped?: () => boolean;
  /** The load and coverage rows the caller made its key from: proven on these. Read here when not given. */
  keyed?: { load: any; coverage: any };
}
export interface ProofResult { failed: 'P2' | 'P6' | 'P7' | 'P8' | null; lines: number }

/**
 * P6 to P8 for one company of one published pair, read afresh. P8 starts from RAW and not from the stored lines, so
 * that a line missing from the stored list is found too: every item of the company's orders of the load's year, a
 * batch at a time, is calculated by the shared rules and compared with the stored line. Each batch has a transaction
 * of its own, so that a long proof holds no connection between batches. `lines` is how many order lines were read.
 */
export async function proveLines(db: any, pair: PublishedPair, options: ProofOptions = {}): Promise<ProofResult> {
  const { SELECT } = (cds as any).ql;
  const { company_code, open, ageing } = pair;
  const read = (query: any): Promise<any[]> => db.tx((tx: any) => tx.run(query));
  if (!ageing || ageing.load_id !== open.load_id) return { failed: 'P2', lines: 0 };
  const load_id = ageing.load_id;
  const [coverage] = options.keyed ? [options.keyed.coverage] : await read(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .where({ version: ageing.version, company_code }));
  const [load] = options.keyed ? [options.keyed.load] : await read(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!coverage || !load) return { failed: 'P2', lines: 0 };
  const rawKey = { load_id, source: load.source, MANDT: load.client };
  const sooner = await db.tx((tx: any) => datesAndOrders(tx, rawKey, load_id, company_code, coverage));
  if (sooner) return { failed: sooner, lines: 0 };

  const year = await db.tx((tx: any) => loadYearFor(tx, load_id));
  if (!year) return { failed: 'P8', lines: 0 };
  const rules = { categories: JSON.parse(coverage.categories), included_states: JSON.parse(coverage.included_states) };
  const size = options.batch ?? BATCH;
  const orders = SELECT.from('jod.raw.EKKO').columns('EBELN')
    .where({ ...rawKey, BUKRS: company_code, BEDAT: { like: `${year}%` } });
  let after: { EBELN: string; EBELP: string } | undefined;
  let lines = 0;
  let matched = 0;
  for (;;) {
    if (options.stopped?.()) throw new ProofStopped();
    const next = SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP').where(rawKey).where({ EBELN: { in: orders } });
    // The first column on its own too, so that the database can start at it and does not read from the top each time.
    if (after) next.where({ EBELN: { '>=': after.EBELN } }).where([keyPast(['EBELN', 'EBELP'], '>', '>', after)]);
    const items: Array<{ EBELN: string; EBELP: string }> = await read(next.orderBy('EBELN', 'EBELP').limit(size));
    if (!items.length) break;
    const first = items[0];
    const last = items[items.length - 1];
    lines += items.length;
    const found = await db.tx(async (tx: any) => {
      const held = await tx.run(SELECT.from(LINES).where({ load_id, company_code })
        .where({ document_key: { '>=': first.EBELN } }).where({ document_key: { '<=': last.EBELN } })
        .where([keyPast(['document_key', 'line_key'], '>', '>=', first), 'and', keyPast(['document_key', 'line_key'], '<', '<=', last)]));
      const answers = await ledgerOf(tx, load_id,
        items.map((item) => ({ document_key: item.EBELN, line_key: item.EBELP })), options.historyLimit);
      return answers && compared(items.length, held, answers, rules);
    });
    if (found === null) return { failed: 'P8', lines };
    matched += found;
    after = last;
    if (items.length < size) break;
  }
  // Every stored line has been met in the walk: none stands outside it.
  const [stored] = await read(SELECT.from(LINES).columns(count()).where({ load_id, company_code }));
  const whole = matched === Number(coverage.included_lines) && Number(stored.lines) === matched;
  return { failed: whole ? null : 'P8', lines };
}

// The keys after (or before) a two-part key, in the order of the two columns.
function keyPast([major, minor]: [string, string], side: '>' | '<', last: '>' | '>=' | '<' | '<=',
  key: { EBELN: string; EBELP: string }) {
  return { xpr: [{ ref: [major] }, side, { val: key.EBELN }, 'or', { xpr: [
    { ref: [major] }, '=', { val: key.EBELN }, 'and', { ref: [minor] }, last, { val: key.EBELP }] }] };
}

// The ledger's answer for a batch, in halves where its history is too large for one read. `null` when a single line
// is over the limit: it cannot be proven.
async function ledgerOf(db: any, load_id: string, keys: LineKey[], historyLimit?: number): Promise<LineLedger[] | null> {
  const answer = await poLedgerLines(db, load_id, keys, historyLimit === undefined ? {} : { historyLimit });
  if (!answer.tooMuchHistory) return [answer];
  if (keys.length === 1) return null;
  const middle = Math.ceil(keys.length / 2);
  const first = await ledgerOf(db, load_id, keys.slice(0, middle), historyLimit);
  const second = first && await ledgerOf(db, load_id, keys.slice(middle), historyLimit);
  return second ? [...first!, ...second] : null;
}

// One batch: each order line has exactly one outcome, and each stored line is exactly what the shared rules give.
// Answers the number of stored lines matched, or `null` when anything differs. There is no tolerance.
export function compared(asked: number, held: any[], answers: LineLedger[],
  rules: { categories: string[]; included_states: string[] }): number | null {
  const id = (document_key: string, line_key: string) => `${document_key}\0${line_key}`;
  const stored = new Map<string, any>(held.map((row) => [id(row.document_key, row.line_key), row]));
  let answered = 0;
  let matched = 0;
  for (const answer of answers) {
    if (answer.refused.length) return null;
    answered += answer.lines.length + answer.excluded.length;
    // Listed by the ledger as not valued: the published total leaves it out, so no line may be stored.
    if (answer.excluded.some((line) => stored.has(id(line.document_key, line.line_key)))) return null;
    for (const line of answer.lines) {
      const kept = stored.get(id(line.document_key, line.line_key));
      const open = openOfLine(line, rules);
      if (!open || (open.document.coefficient === 0n && open.local.coefficient === 0n)) {
        if (kept) return null;
        continue;
      }
      if (!kept || compareDecimal(open.document, amount(kept.open_document)) !== 0
        || compareDecimal(open.local, amount(kept.open_local)) !== 0
        || kept.currency_document !== line.currency_document || kept.currency_local !== line.currency_local
        || kept.category !== line.document_category || day(kept.document_date) !== line.document_date) return null;
      matched += 1;
    }
  }
  return answered === asked ? matched : null;
}

// Every line of the company beside its order and item, grouped by all that P6 and P7 look at, so that each rule is
// applied once to each kind of line and not once to each line. A left join: a line with no order or no item stays,
// and is seen by the count of orders or items falling short of the count of lines.
function lineKinds(rawKey: RawKey, load_id: string, company_code: string) {
  const of = (alias: string) => [
    { ref: [alias, 'load_id'] }, '=', { ref: ['l', 'load_id'] }, 'and',
    { ref: [alias, 'source'] }, '=', { val: rawKey.source }, 'and',
    { ref: [alias, 'MANDT'] }, '=', { val: rawKey.MANDT }, 'and',
    { ref: [alias, 'EBELN'] }, '=', { ref: ['l', 'document_key'] },
  ];
  const grouped = [
    ...['document_date', 'age_days', 'bucket', 'currency_document', 'currency_local', 'category']
      .map((column) => ({ ref: ['l', column] })),
    ...['BUKRS', 'BEDAT', 'WAERS', 'BSTYP'].map((column) => ({ ref: ['o', column] })),
    { ref: ['i', 'RETPO'] },
  ];
  const orders = { join: 'left', args: [{ ref: [LINES], as: 'l' }, { ref: ['jod.raw.EKKO'], as: 'o' }], on: of('o') };
  return {
    SELECT: {
      from: {
        join: 'left',
        args: [orders, { ref: ['jod.raw.EKPO'], as: 'i' }],
        on: [...of('i'), 'and', { ref: ['i', 'EBELP'] }, '=', { ref: ['l', 'line_key'] }],
      },
      columns: [
        ...grouped, count(),
        { func: 'count', args: [{ ref: ['o', 'EBELN'] }], as: 'orders' },
        { func: 'count', args: [{ ref: ['i', 'EBELN'] }], as: 'items' },
        aggregate('min', 'open_document', 'document_low'), aggregate('max', 'open_document', 'document_high'),
        aggregate('min', 'open_local', 'local_low'), aggregate('max', 'open_local', 'local_high'),
      ],
      where: [{ ref: ['l', 'load_id'] }, '=', { val: load_id }, 'and',
        { ref: ['l', 'company_code'] }, '=', { val: company_code }],
      groupBy: grouped,
    },
  };
}
