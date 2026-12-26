// "Run now": load the year from the source into RAW, then for each measure build CORE, stage against the source's control
// totals and publish what checked out. One run at a time (RunLock). Admin-started through srv/run-service.ts.
// Each measure stands alone: one that cannot be built or checked does not stop the others, and nothing that failed its
// controls goes live (publishMeasure refuses anything but a checked version).
import { randomUUID } from 'node:crypto';
import cds from '@sap/cds';
import { logEvent, memoryMb, runContext } from './events.ts';
import { buildAllocationFromLoad } from '../srv/core-allocation.ts';
import { publishAllocation, stageAllocation } from '../srv/allocation-publish.ts';
import { buildFiscalPeriodsFromLoad } from '../srv/core-fiscal.ts';
import { publishFiscalPeriods, stageFiscalPeriods } from '../srv/fiscal-publish.ts';
import { buildIncompleteOriginFromLoad } from '../srv/core-incomplete-origin.ts';
import { publishIncompleteOrigin, stageIncompleteOriginFromLoad } from '../srv/incomplete-origin-publish.ts';
import { buildLifecycleFromLoad } from '../srv/core-lifecycle.ts';
import { publishLifecycle, stageLifecycle } from '../srv/lifecycle-publish.ts';
import { buildTimingFromLoad } from '../srv/core-timing.ts';
import { publishTiming, stageTiming } from '../srv/timing-publish.ts';
import { buildPoCountsFromLoad } from '../srv/core-po-counts.ts';
import { publishPoCounts, stagePoCounts } from '../srv/po-counts-publish.ts';
import { buildCommitmentAgeingFromLoad } from '../srv/core-commitment-ageing.ts';
import { publishCommitmentAgeing, stageCommitmentAgeing } from '../srv/commitment-ageing-publish.ts';
import { buildOpenCommitmentFromLoad } from '../srv/core-open-commitment.ts';
import { publishOpenCommitment, stageOpenCommitment } from '../srv/open-commitment-publish.ts';
import { buildPayablesAgeingFromLoad } from '../srv/core-payables-ageing.ts';
import { publishPayablesAgeing, stagePayablesAgeingFromSource } from '../srv/payables-ageing-publish.ts';
import type { PayablesAgeingSettings } from '../srv/measures/payablesAgeing.ts';
import { buildRecoverableMoneyFromLoad } from '../srv/core-recoverable-money.ts';
import { publishRecoverableMoney, stageRecoverableMoney } from '../srv/recoverable-money-publish.ts';
import { buildPeopleFromLoad } from '../srv/core-people.ts';
import { publishPeople, stagePeopleFromSource } from '../srv/people-publish.ts';
import { loadCreatorNames } from './creator-names.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { publishDpc, stageDpc } from '../srv/dpc-publish.ts';
import { fiControlGaps } from '../srv/measures/downPaymentChains.ts';
import { buildReceived } from '../srv/core-received.ts';
import { publishReceived, recordReceivedExceptions, stageReceived } from '../srv/received-publish.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { publishInvoiced, publishMeasure, stageCommitted, stageInvoiced } from '../srv/publish.ts';
import { buildIntercompany } from '../srv/intercompany-build.ts';
import { intercompanyTotals, publishIntercompany, stageIntercompany } from '../srv/intercompany-publish.ts';
import { buildProjectCosts } from '../srv/project-costs-build.ts';
import { publishProjectCosts, stageProjectCosts } from '../srv/project-costs-publish.ts';
import { refuse } from '../srv/scope.ts';
import { recordBoundaryProblem, persistRunProblems, RunProblem } from '../srv/run-problems.ts';
import type { ControlContext, ControlSource } from './controls.ts';
import { selectRows } from './sql.ts';
import { clearUnpublished, planRebuild } from './rebuild.ts';
import { discardLoad, findCompleteLoad, findResumable, loadFromSource, planSignature, RESUME_WINDOW_MS, type LoadOptions, type LoadResult } from './loader.ts';
import { PLANS } from './plan.ts';
import { fenceLock, instanceId, isStale, startHeartbeat, LOCK_EXPIRY_MS } from './lock.ts';

export interface RunConfig {
  load: LoadOptions;
  controls: ControlSource;
  /** Measures to run, by name; all wired measures when empty. */
  measures?: string[];
  /** Called once if the run finds its lock taken over by another process (also what stops the run). */
  onLost?: () => void;
  /** Carry on the newest unfinished load of this year, client and source (started within 24 hours, its run not still going): tables it finished are kept. */
  resume?: boolean;
  /** Build again on the newest complete load of this year, client and source: nothing is read from the source. */
  rebuild?: boolean;
  /** Milliseconds between lock heartbeats (a minute unless a test says otherwise). */
  heartbeatMs?: number;
  /** Deployment settings for Payables ageing: age_basis is required at runtime and has no default. */
  payables?: { age_basis?: string; as_of?: string };
}

export interface MeasureOutcome { measure: string; status: 'published' | 'not-published' | 'publish-refused' | 'build-failed'; version: number | null; problem: string; seconds?: number; rss_mb?: number; peak_rss_mb?: number }
export interface RunOutcome { run_id: string; status: 'published' | 'partial' | 'failed' | 'canary'; load_id: string | null; problem: string; measures: MeasureOutcome[] }


interface Job {
  measure: string;
  publish: (db: any, version: number) => Promise<void>;
  run: (db: any, load_id: string, controls: ControlSource, c: ControlContext,
    settings?: { payables?: RunConfig['payables']; source?: { relations?: Record<string, string>; schema?: string }; accountGroups?: LoadOptions['accountGroups']; costGroups?: LoadOptions['costGroups'] }) => Promise<{ version: number; status: string; problem: string }>;
}
// The ageing settings of config/commitment-ageing.json, written out here because the load code does not read config files.
// A test keeps the two the same; change both together.
export const AGEING_SETTINGS = { metric_revision: 'commitment-ageing-v1', bucket_upper_days: [30, 60, 90], max_lookback_days: 730 };

export const JOBS: Job[] = [
  {
    measure: 'invoiced',
    publish: publishInvoiced,
    async run(db, load_id, controls, c) {
      const { exceptions } = await buildInvoiced(db, load_id);
      return stageInvoiced(db, load_id, await controls.read('invoiced', c) as any, { run_id: c.run_id, exceptions });
    },
  },
  {
    // Fiscal periods regroup the Invoiced lines by company fiscal period. For a calendar-month variant a period is a month, so the
    // source's Invoiced totals by month are the outside check on every period total. Other variants are refused (see the build).
    measure: 'fiscal-periods',
    publish: publishFiscalPeriods,
    async run(db, load_id, controls, c) {
      const outside = await controls.read('invoiced', c) as any[];
      if (!outside.length) throw new Error('No Invoiced totals from the source to check the fiscal periods against');
      await buildFiscalPeriodsFromLoad(db, load_id);
      return stageFiscalPeriods(db, load_id, outside);
    },
  },
  {
    // Incomplete invoice origin: the companies without invoices with, or without, a purchase order (a working rule, to be
    // confirmed by Finance), from the Invoiced lines. It needs the checked Invoiced figure of the load.
    measure: 'incomplete-origin',
    publish: publishIncompleteOrigin,
    async run(db, load_id) {
      await buildIncompleteOriginFromLoad(db, load_id);
      return stageIncompleteOriginFromLoad(db, load_id);
    },
  },
  {
    // Committed checks its rows against the source's totals twice: per company and currency while building, then by month.
    measure: 'committed',
    publish: (db, version) => publishMeasure(db, 'committed', version),
    async run(db, load_id, controls, c) {
      const listed = await buildCommitted(db, load_id, await controls.read('committed_build', c) as any, { year: c.year, run_id: c.run_id });
      return stageCommitted(db, load_id, await controls.read('committed', c) as any, listed);
    },
  },
  {
    // Receipts of the year's goods-receipt events, checked by company, month, basis and currency like Invoiced.
    measure: 'received',
    publish: publishReceived,
    async run(db, load_id, controls, c) {
      const built = await buildReceived(db, load_id);
      // F4: the listed receipts are stored for this run (own transaction); the stage takes them out of
      // the source totals. Without a run_id (a direct job call) nothing is recorded.
      if (c.run_id) await recordReceivedExceptions(db, c.run_id, built.exceptions);
      // F7: window orphans the build listed are stored for this run the same way (their DataNotes
      // were written by the build, keyed by load); they carry no control contribution.
      if (c.run_id && built.orphanRecords?.length) {
        await persistRunProblems(db, c.run_id, 'received', new RunProblem('orphan_item', built.orphanRecords, 'LIST', 'build'));
      }
      // run_id threads the stage's key-diff diagnosis records to this run; absent (a direct job call) it records nothing.
      return stageReceived(db, load_id, await controls.read('received', c) as any, { run_id: c.run_id, exceptions: built.exceptions });
    },
  },
  {
    // Open Commitment is checked three times against the source's own totals: the net of every PO line and the received and
    // invoiced totals while building, then the open amounts by company, basis and currency when staging.
    measure: 'open-commitment',
    publish: publishOpenCommitment,
    async run(db, load_id, controls, c) {
      const net = await controls.read('open_build', c) as any[];
      const progress = await controls.read('open_progress', c) as any[];
      const listed = await buildOpenCommitmentFromLoad(db, load_id, c.year, { controls: net as any, progress_controls: progress as any }, c.run_id);
      const expected = (await controls.read('open', c) as any[]).map((row) => ({ ...row, period: 'ALL' }));
      return stageOpenCommitment(db, load_id, expected, listed);
    },
  },
  {
    // Commitment Ageing sorts the same open commitment into age buckets as of 31 December of the load's year, with the
    // settings of config/commitment-ageing.json. It is checked against the same net and progress totals and, because the
    // buckets must add up to the open amounts, against the source's open commitment too.
    measure: 'commitment-ageing',
    publish: publishCommitmentAgeing,
    async run(db, load_id, controls, c) {
      const net = await controls.read('open_build', c) as any[];
      const progress = await controls.read('open_progress', c) as any[];
      const open = await controls.read('open', c) as any[];
      const calculated = await buildCommitmentAgeingFromLoad(db, load_id, c.year, { controls: net as any, progress_controls: progress as any }, {
        business_date: `${c.year}-12-31`, time_zone: 'Europe/London',
        ageing: AGEING_SETTINGS,
      }, open, c.run_id);
      return stageCommitmentAgeing(db, load_id, calculated);
    },
  },
  {
    // PO counts: the source's PO lines per company (from the net totals' counts, which every valued line is in once per basis)
    // are checked against the loaded rows, and the source's PO headers and lines for the selected population against the result.
    // The vendor counts have no independent figure yet; they are counted from the same lines.
    measure: 'po-counts',
    publish: publishPoCounts,
    async run(db, load_id, controls, c) {
      const net = (await controls.read('open_build', c) as any[]).filter((row) => row.basis === 'DOCUMENT');
      const sourceRows = [...new Set(net.map((row) => row.company_code))].map((company_code) => ({ company_code,
        rows: net.filter((row) => row.company_code === company_code).reduce((sum, row) => sum + Number(row.count), 0) }));
      const expected = await controls.read('po_counts', c) as any[];
      if (!expected.length) throw new Error('No PO counts from the source');
      const result = await buildPoCountsFromLoad(db, load_id, c.year, sourceRows, expected, c.run_id);
      return stagePoCounts(db, load_id, result);
    },
  },
  {
    // Allocation splits the year's Committed amounts (PO lines, deleted ones at what was consumed) over their account lines. The
    // source's Committed totals check the selected lines and its account-row counts the EKKN rows; the split itself is the app's.
    measure: 'allocation',
    publish: publishAllocation,
    async run(db, load_id, controls, c) {
      const committed = await controls.read('committed', c) as any[];
      const accounts = await controls.read('allocation_accounts', c) as any[];
      if (!committed.length || !accounts.length) throw new Error('No Committed totals or account-row counts from the source');
      const result = await buildAllocationFromLoad(db, load_id, c.year, committed, accounts, c.run_id);
      return stageAllocation(db, load_id, result);
    },
  },
  {
    // Lifecycle, PO-line half: delivery and invoice status per PO line. Checked against the source's net and progress totals (the
    // Open Commitment sets) and its status groups. The payment statuses are not built yet, so that part of the screen stays empty.
    measure: 'lifecycle',
    publish: publishLifecycle,
    async run(db, load_id, controls, c) {
      const net = await controls.read('open_build', c) as any[];
      const progress = await controls.read('open_progress', c) as any[];
      const statuses = await controls.read('lifecycle_statuses', c) as any[];
      // An all-listed population may have no status groups at the source: the build decides, from the
      // ledger, whether that emptiness is explained (D2) or must refuse.
      const result = await buildLifecycleFromLoad(db, load_id, c.year, { controls: net as any, progress_controls: progress as any }, statuses, c.run_id);
      return stageLifecycle(db, load_id, result);
    },
  },
  {
    // Invoice timing pairs each invoice receipt of the year with the single goods receipt of its PO item. The source's invoice and
    // ambiguous counts per company are the outside check; the lag figures themselves are the app's (the oracle's per-month medians
    // cannot be added to a company figure).
    measure: 'invoice-timing',
    publish: publishTiming,
    async run(db, load_id, controls, c) {
      const source = await controls.read('timing_invoices', c) as any[];
      if (!source.length) throw new Error('No invoice counts from the source');
      return stageTiming(db, load_id, await buildTimingFromLoad(db, load_id, c.year, source));
    },
  },
  {
    // Down-payment chains: the source's row counts per company are the outside check on what was loaded, the FI totals the
    // outside reconciliation. The windows are the load's year: period and running total both start on 1 January.
    measure: 'down-payment-chains',
    publish: publishDpc,
    async run(db, load_id, controls, c) {
      const source_counts = await controls.read('dpc_counts', c) as any[];
      if (!source_counts.length) throw new Error('No source row counts for down-payment chains');
      const windows = { period: { from: `${c.year}-01-01`, through: `${c.year}-12-31` }, running_total: { from: `${c.year}-01-01`, through: `${c.year}-12-31` } };
      // The FI totals are the only outside check on the amounts (the staged result is compared with the one just calculated),
      // so a run without them is refused, like a run without row counts.
      const fi_controls = await controls.read('dpc_fi', c) as any[];
      if (!fi_controls.length) throw new Error('No FI totals for down-payment chains');
      // A company with no FI row would publish unchecked (its reconciliation reads "not available"): refuse, name it.
      const covered = new Set(fi_controls.map((row) => row.BUKRS));
      const uncovered = source_counts.map((row) => row.company_code).filter((company) => !covered.has(company));
      if (uncovered.length) throw new Error(`No FI totals for company: ${uncovered.join(', ')}`);
      const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls });
      // A real load whose chain amounts differ from the FI totals does not go live. A synthetic load only shows the difference.
      // A real load also refuses a group with no control for K or J (not a verified zero) and FI money outside every group,
      // before staging, so no version is staged and the active one cannot move.
      const [load] = await db.run((cds as any).ql.SELECT.from('jod.raw.Loads').where({ load_id }));
      // The publication gate certifies the gross bridge only. The dashboard measures stay net; a net difference
      // against the gross FI control is a basis difference, recorded as an uncertified diagnostic, never a refusal.
      const grossDiffering = calculated.gross_adjusted_controls
        .filter((row) => row.verdict === 'mismatch')
        .map((row) => `${row.company}/${row.currency}/${row.account} (${row.account === 'awaiting_release' ? 'K' : 'J'})`);
      const netUncertified = calculated.groups.filter((g) => g.reconciliation.verdict !== 'reconciled'
        && g.gross_reconciliation.verdict === 'reconciled');
      if (netUncertified.length) {
        logEvent('run.dpc_net_uncertified', { run_id: c.run_id, measure: 'down-payment-chains',
          groups: netUncertified.map((g) => `${g.company}/${g.currency}`), basis: 'net', status: 'uncertified',
          reason: 'net basis differs from gross FI control; independent net certification is unproven without an independent FI-side net/tax source' }, 'warn');
      }
      const gaps = fiControlGaps(calculated.groups, fi_controls);
      if (load?.source !== 'synthetic') {
        const problems: string[] = [];
        if (grossDiffering.length) problems.push(`DPC gross FI totals differ for: ${grossDiffering.join(', ')}`);
        if (gaps.missing.length) problems.push(`No FI control for down-payment chains: ${gaps.missing.join(', ')}`);
        if (gaps.unmatched.length) problems.push(`FI control has money with no down-payment group: ${gaps.unmatched.join(', ')}`);
        if (problems.length) throw new Error(problems.join('; '));
      }
      return stageDpc(db, load_id, { ...calculated, windows, source_counts }, { run_id: c.run_id });
    },
  },
  {
    // Paid also checks every entry class (vendor payment, non-cash, down payment, unclassified); a missing class set fails the check.
    measure: 'paid',
    publish: publishPaid,
    async run(db, load_id, controls, c) {
      const { exceptions } = await buildPaid(db, load_id);
      return stagePaid(db, load_id, await controls.read('paid', c) as any, await controls.read('paid_classes', c) as any, { run_id: c.run_id, exceptions });
    },
  },
  {
    // After Paid: its Paid lines are the ones built there. Trade between the group's own companies, from the load's rows.
    measure: 'intercompany',
    publish: publishIntercompany,
    async run(db, load_id, _controls, _c, settings) {
      const { lines } = await buildIntercompany(db, load_id, { accountGroups: settings?.accountGroups });
      return stageIntercompany(db, load_id, intercompanyTotals(lines.map((line) => ({ ...line, company_code: line.company }))));
    },
  },
  {
    // Cost, revenue and margin by project, from the load's own project totals (docs/measures/project-costs.md). A draft:
    // Finance has not confirmed the definition.
    measure: 'project-costs',
    publish: publishProjectCosts,
    async run(db, load_id, _controls, c, settings) {
      const { expected } = await buildProjectCosts(db, load_id, { year: c.year, costGroups: settings?.costGroups });
      return stageProjectCosts(db, load_id, expected);
    },
  },
  {
    // People publishes the supported PO activity from RAW on the document-date basis and marks
    // creator classification not available. It counts every order created, so it is checked against the source's
    // own order headers, not against PO counts, which count only orders with an eligible line.
    measure: 'people',
    publish: publishPeople,
    async run(db, load_id, controls, c, settings) {
      const headers = await controls.read('people_orders', c) as any[];
      if (!headers.length) throw new Error('No order headers from the source for People');
      // Every company of the load is built too, so a company the control leaves out fails instead of going missing.
      const [load] = await db.run((cds as any).ql.SELECT.from('jod.raw.Loads').where({ load_id }));
      const loaded = await db.run((cds as any).ql.SELECT.from('jod.raw.EKKO').columns('BUKRS')
        .where({ load_id, source: load.source, MANDT: load.client, BSTYP: 'F',
          BEDAT: { between: `${c.year}0101`, and: `${c.year}1231` } }).groupBy('BUKRS'));
      const companies = new Set([...headers.map((row) => String(row.company_code)), ...loaded.map((row: any) => String(row.BUKRS))]);
      const built = await buildPeopleFromLoad(db, load_id, { companies, start: `${c.year}-01-01`, end: `${c.year}-12-31` });
      // The orders left out are listed in this run's exception report.
      if (c.run_id && built.excluded.length) {
        await persistRunProblems(db, c.run_id, 'people', new RunProblem('blank_po_currency', built.excluded, 'LIST', 'build'));
      }
      const staged = await stagePeopleFromSource(db, load_id, headers.map((row) => ({
        company_code: String(row.company_code), po_headers: Number(row.po_headers),
        currency: String(row.currency), amount: String(row.total),
      })));
      await loadCreatorNames(db, load_id, settings?.source);
      return staged;
    },
  },
  {
    // Payables ageing reconstructs the open vendor item position at the key date from RAW (BSIK/BSAK/BKPF/T001/TCURX),
    // aged by posting date only. Finance decision 0.9 requires an explicit basis with no default.
    measure: 'payables-ageing',
    publish: publishPayablesAgeing,
    async run(db, load_id, controls, c, settings) {
      if (!settings?.payables?.age_basis) {
        throw new Error('Supplier invoice ageing is unavailable: Finance decision 0.9 must set the invoice-age basis');
      }
      const as_of = settings.payables.as_of ?? `${c.year}-12-31`;
      const expected = (await controls.read('payables_ageing', c) as any[]).map((row) => ({ ...row, period: 'ALL' }));
      if (!expected.length) throw new Error('No Payables Ageing control totals from the source');
      await buildPayablesAgeingFromLoad(db, load_id, {
        settings: { age_basis: settings.payables.age_basis as PayablesAgeingSettings['age_basis'] },
        as_of, run_id: c.run_id,
      });
      return stagePayablesAgeingFromSource(db, load_id, expected as any);
    },
  },
  {
    // Recoverable money: possible duplicate supplier invoices and possible unused supplier credits and advances as of
    // 31 December of the load year, in document currency only. No external source control totals exist yet, so staging
    // checks the stored CORE rows and per-company coverage markers against the publication just built (an integrity
    // check, not a SAP reconciliation); a mismatch never publishes.
    measure: 'recoverable-money',
    publish: publishRecoverableMoney,
    async run(db, load_id, _controls, c) {
      const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: `${c.year}-12-31` });
      return stageRecoverableMoney(db, load_id, publication);
    },
  },
];

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** How long a queued run waits for a task to claim it before it is failed (the launcher is missing or broken). */
export const QUEUE_WAIT_MS = 30 * 60_000;

// Takes the lock for `run_id` inside `tx`. 409 while a live run holds it; a lock whose run has not beaten for five minutes (see load/lock.ts)
// is a dead process's: compare-and-swap fails the run behind it on the beat we saw, then only the lock row we saw is deleted.
async function takeLock(tx: any, run_id: string, now: string): Promise<void> {
  const { SELECT, INSERT, DELETE, UPDATE } = (cds as any).ql;
  const [held] = await tx.run(SELECT.from('jod.load.RunLock').where({ name: 'run' }));
  const [heldRun] = held ? await tx.run(SELECT.from('jod.load.Runs').columns('status', 'heartbeat_at').where({ run_id: held.run_id })) : [];
  if (held && !isStale(held, heldRun)) refuse(409, 'A run is already in progress', 'RunInProgress');
  if (held) {
    if (heldRun?.status === 'running') {
      const failed = await tx.run(UPDATE('jod.load.Runs').set({ status: 'failed', problem: `Abandoned: no heartbeat for ${Math.round(LOCK_EXPIRY_MS / 60_000)} minutes (the process running it is gone)`, finished_at: new Date().toISOString() })
        .where({ run_id: held.run_id, status: 'running', heartbeat_at: heldRun.heartbeat_at ?? null }));
      if (!failed) refuse(409, 'A run is already in progress', 'RunInProgress');
    }
    const taken = await tx.run(DELETE.from('jod.load.RunLock').where({ name: 'run', run_id: held.run_id }));
    if (!taken) refuse(409, 'A run is already in progress', 'RunInProgress');
  }
  try {
    await tx.run(INSERT.into('jod.load.RunLock').entries({ name: 'run', run_id, since: now, owner: instanceId() }));
  } catch (error) {
    // Two starts at once: the other one took the lock row between our read and our insert. Anything else is a real error.
    if (/unique|duplicate/i.test(error instanceof Error ? error.message : String(error))) refuse(409, 'A run is already in progress', 'RunInProgress');
    throw error;
  }
}

/**
 * The measures a run will attempt, in JOBS build order. Empty/undefined wanted means every wired
 * measure. A deployment can narrow this (jod.load.measures) — the caller passes its effective list.
 */
export function effectiveMeasures(wanted?: string[]): string[] {
  const all = JOBS.map((job) => job.measure);
  if (!wanted?.length) return all;
  const picked = new Set(wanted);
  return all.filter((measure) => picked.has(measure));
}

// The effective plan as stored on the Runs row. `planned` wins when given (including an explicit
// empty plan for a canary); otherwise it is the effective list for `wanted`. Null when not recorded.
function plannedText(planned: string[] | undefined, wanted: string[] | undefined): string | null {
  if (planned !== undefined) {
    const picked = new Set(planned);
    return JOBS.map((job) => job.measure).filter((measure) => picked.has(measure)).join(',');
  }
  return effectiveMeasures(wanted).join(',');
}

/**
 * Takes the single run lock and records the run as running. Refuses (409) while another run holds it.
 * With `queue` it only records a request (status `queued`, no lock): a task started by an approved launcher claims it (`claimRun`),
 * so the load runs in its own container instead of in the web process. Refused while a run is going or another request waits.
 * `measures` keeps the requested subset (used by the task claim); `planned_measures` records the effective plan.
 */
export async function startRun(db: any, requested_by: string, year: string, options: { queue?: boolean; resume?: boolean; rebuild?: boolean; measures?: string[]; planned_measures?: string[] } = {}): Promise<string> {
  const { SELECT, INSERT } = (cds as any).ql;
  const run_id = randomUUID();
  const planned_measures = plannedText(options.planned_measures, options.measures);
  await db.tx(async (tx: any) => {
    const now = new Date().toISOString();
    if (options.queue) {
      await expireUnclaimed(tx);
      const [held] = await tx.run(SELECT.from('jod.load.RunLock').where({ name: 'run' }));
      const [heldRun] = held ? await tx.run(SELECT.from('jod.load.Runs').columns('heartbeat_at').where({ run_id: held.run_id })) : [];
      const [waiting] = await tx.run(SELECT.from('jod.load.Runs').columns('run_id').where({ status: 'queued' }));
      if ((held && !isStale(held, heldRun)) || waiting) refuse(409, 'A run is already in progress or waiting to start', 'RunInProgress');
      await tx.run(INSERT.into('jod.load.Runs').entries({ run_id, started_at: now, requested_by, year, status: 'queued', resume: options.resume === true, rebuild: options.rebuild === true, measures: options.measures?.join(',') || null, planned_measures }));
      return;
    }
    await takeLock(tx, run_id, now);
    await tx.run(INSERT.into('jod.load.Runs').entries({ run_id, started_at: now, requested_by, year, status: 'running', owner: instanceId(), heartbeat_at: now, planned_measures }));
  });
  return run_id;
}

/** Fails queued runs that no task claimed within QUEUE_WAIT_MS, so a missing launcher shows as a failed run, not a request that waits for ever. */
export async function expireUnclaimed(db: any, now = Date.now()): Promise<string[]> {
  const { SELECT, UPDATE } = (cds as any).ql;
  const queued: any[] = await db.run(SELECT.from('jod.load.Runs').columns('run_id', 'started_at').where({ status: 'queued' }));
  const late = queued.filter((r) => now - new Date(r.started_at).getTime() > QUEUE_WAIT_MS).map((r) => r.run_id);
  for (const run_id of late) {
    await db.run(UPDATE('jod.load.Runs').set({ status: 'failed', finished_at: new Date().toISOString(),
      problem: `Not started: no task claimed this run within ${Math.round(QUEUE_WAIT_MS / 60_000)} minutes (is the task launcher set up?)` }).where({ run_id, status: 'queued' }));
  }
  return late;
}

/** The oldest queued run, or null. */
export async function nextQueued(db: any): Promise<string | null> {
  const { SELECT } = (cds as any).ql;
  const [next] = await db.run(SELECT.from('jod.load.Runs').columns('run_id').where({ status: 'queued' }).orderBy('started_at').limit(1));
  return next?.run_id ?? null;
}

/**
 * A task claims a queued run: takes the lock for it and marks it running, in one transaction, so a run is claimed once (a second claim
 * finds it no longer queued) and only while no live run holds the lock. 409 otherwise.
 */
export async function claimRun(db: any, run_id: string): Promise<void> {
  const { SELECT, UPDATE } = (cds as any).ql;
  await db.tx(async (tx: any) => {
    const [row] = await tx.run(SELECT.from('jod.load.Runs').columns('status').where({ run_id }));
    if (!row || row.status !== 'queued') refuse(409, 'That run is not waiting to start', 'NotQueued');
    const now = new Date().toISOString();
    await takeLock(tx, run_id, now);
    const claimed = await tx.run(UPDATE('jod.load.Runs').set({ status: 'running', owner: instanceId(), started_at: now, heartbeat_at: now }).where({ run_id, status: 'queued' }));
    if (!claimed) refuse(409, 'That run is not waiting to start', 'NotQueued');
  });
}

const persistMeasure = (db: any, run_id: string, m: MeasureOutcome) => db.run((cds as any).ql.UPSERT.into('jod.load.RunMeasures')
  .entries({ run_id, measure: m.measure, status: m.status, version: m.version, problem: m.problem, seconds: m.seconds, rss_mb: m.rss_mb, peak_rss_mb: m.peak_rss_mb }));

/** Does the work of a run that startRun began, and always ends it and releases the lock. */
export async function executeRun(db: any, run_id: string, config: RunConfig): Promise<RunOutcome> {
  const { INSERT, UPDATE, DELETE } = (cds as any).ql;
  const outcome: RunOutcome = { run_id, status: 'failed', load_id: null, problem: '', measures: [] };
  const year = config.load.year ?? '2025';
  // The lock's heartbeat runs for the whole run. If another process takes the lock over (our beats did not arrive), the run stops at
  // the next slice or measure instead of carrying on beside the new run.
  const beat = startHeartbeat(db, run_id, config.onLost, config.heartbeatMs);
  const runStarted = Date.now();
  runContext.clear();
  runContext.set({ run_id, phase: 'loading' });
  logEvent('run.start', { run_id, year, ...memoryMb() });
  const stopped = (): string => (beat.lost() ? 'Stopped: another process took over the run lock (no heartbeat reached the database)' : '');
  try {
    // Record the effective plan before the load so a live run shows it while loading. A canary builds
    // nothing; a rebuild's real plan is recorded after its load and planRebuild are known.
    if (config.load.canaryCompany) await db.run(UPDATE('jod.load.Runs').set({ planned_measures: '' }).where({ run_id }));
    else if (!config.rebuild) await db.run(UPDATE('jod.load.Runs').set({ planned_measures: effectiveMeasures(config.measures).join(',') }).where({ run_id }));
    let resume: string | undefined;
    if (config.resume) {
      resume = await findResumable(db, { year, client: config.load.client ?? '300', source: config.load.source ?? 'qas-extract' }) ?? undefined;
      if (resume) await db.run(UPDATE('jod.load.Runs').set({ resumed_from: resume }).where({ run_id }));
    }
    let load: LoadResult;
    if (config.rebuild) {
      // Nothing is read from the source: the newest complete load is built again (a measure that failed or was refused is fixed in code, not by loading).
      const kept = await findCompleteLoad(db, { year, client: config.load.client ?? '300', source: config.load.source ?? 'qas-extract' }, config.load.plans);
      load = kept ? { load_id: kept, status: 'complete', problem: '', tables: [] }
        : { load_id: '', status: 'failed', problem: 'No complete load of this year, client and source to build on. Run a full load first.', tables: [] };
    } else {
      load = await loadFromSource(db, {
        ...config.load,
        resume,
        shouldStop: () => beat.lost(),
        fence: (tx) => fenceLock(tx, run_id),
        // Recorded before the load writes anything, so a restart can find and remove this load's RAW rows.
        onStart: async (loading_id) => { runContext.set({ load_id: loading_id }); await db.run(UPDATE('jod.load.Runs').set({ loading_id }).where({ run_id })); },
      });
    }
    if (load.status !== 'complete') {
      outcome.problem = config.rebuild ? load.problem : `Load failed: ${load.problem}`;
    } else if (load.canary) {
      // A canary loads one company, builds nothing and keeps nothing. The line says what it proved.
      const rows = load.tables.reduce((n, t) => n + t.loaded_rows, 0);
      const empty = load.tables.filter((t) => t.loaded_rows === 0).map((t) => t.table);
      outcome.status = 'canary';
      outcome.problem = `Canary ${config.load.canaryCompany} loaded: ${rows} rows in ${load.tables.length} tables, ${memoryMb().peak_rss_mb} MB peak, empty: ${empty.join(' ') || 'none'}. Nothing built or published; the load was discarded.`.slice(0, 500);
    } else {
      outcome.load_id = load.load_id;
      runContext.set({ load_id: load.load_id, phase: 'building', table: undefined, slice: undefined });
      await db.run(UPDATE('jod.load.Runs').set({ load_id: load.load_id }).where({ run_id }));
      // A rebuild decides first which measures it builds again (a live one is left alone; a measure and its dependent go together).
      const plan = config.rebuild ? await planRebuild(db, load.load_id, JOBS.map((j) => j.measure), config.measures) : null;
      const planned = plan ? plan.run : effectiveMeasures(config.measures);
      await db.run(UPDATE('jod.load.Runs').set({ planned_measures: planned.join(',') }).where({ run_id }));
      for (const job of JOBS.filter((j) => planned.includes(j.measure))) {
        if (stopped()) { outcome.problem = stopped(); break; }
        const done: MeasureOutcome = { measure: job.measure, status: 'build-failed', version: null, problem: '' };
        const measureStarted = Date.now();
        runContext.set({ measure: job.measure });
        try {
          // What the earlier attempt left is cleared so the measure can be staged again (the plan already left live ones out).
          if (plan && !(await clearUnpublished(db, load.load_id, job.measure)).cleared) throw new Error('Version became live meanwhile: not rebuilt');
          const staged = await job.run(db, load.load_id, config.controls, { db, load_id: load.load_id, year, client: config.load.client ?? '300', run_id }, { payables: config.payables, source: { relations: config.load.relations, schema: config.load.schema }, accountGroups: config.load.accountGroups, costGroups: config.load.costGroups });
          done.version = staged.version;
          if (staged.status === 'checked') {
            done.status = 'publish-refused';
            // Fence: a run that lost its lock must not publish beside the run that took it over.
            if (stopped()) throw new Error(stopped());
            await job.publish(db, staged.version);
            done.status = 'published';
          } else {
            done.status = 'not-published';
            done.problem = staged.problem;
          }
        } catch (error) {
          // Diagnostics boundary (srv/run-problems.ts): a RunProblem keeps its records in RunProblems (written
          // after any build transaction rolled back) and a value-free summary here; a bare Error is recorded
          // under unclassified_fallback and its message is kept truncated exactly as before. The step is the
          // job's build step in F2; a RunProblem from a later slice may carry its own stage/publish step.
          done.problem = await recordBoundaryProblem(db, run_id, job.measure, 'build', error);
        }
        const mem = memoryMb();
        done.seconds = Math.round((Date.now() - measureStarted) / 100) / 10; done.rss_mb = mem.rss_mb; done.peak_rss_mb = mem.peak_rss_mb;
        logEvent('run.measure', { run_id, measure: done.measure, status: done.status, version: done.version, seconds: done.seconds, ...mem }, done.status === 'published' ? 'info' : 'warn');
        outcome.measures.push(done);
        // At once, not at the end: a crash during a later measure must not lose what an earlier one already published.
        await persistMeasure(db, run_id, done).catch((error: unknown) => (cds as any).log('run').warn(`Result of ${done.measure} not written yet; the end of the run writes it again`, error));
      }
      if (plan?.skipped.length) {
        const live = plan.skipped.filter((m) => /live or was live/.test(m.reason)).map((m) => m.measure);
        const held = plan.skipped.filter((m) => !/live or was live/.test(m.reason)).map((m) => `${m.measure} (${m.reason})`);
        outcome.problem = [live.length ? `Not built again (live on this load): ${live.join(', ')}` : '', held.length ? `Not built again: ${held.join(', ')}` : ''].filter(Boolean).join('; ').slice(0, 500);
      }
      const published = outcome.measures.filter((m) => m.status === 'published').length;
      outcome.status = published === outcome.measures.length ? 'published' : published ? 'partial' : 'failed';
    }
  } catch (error) {
    outcome.problem = text(error);
  }
  beat.stop();
  if (stopped() && !outcome.problem) outcome.problem = stopped();
  if (stopped()) outcome.status = 'failed';
  logEvent('run.end', { run_id, status: outcome.status, problem: outcome.problem.slice(0, 300), seconds: Math.round((Date.now() - runStarted) / 1000), published: outcome.measures.filter((m) => m.status === 'published').length, measures: outcome.measures.length, ...memoryMb() }, outcome.status === 'published' || outcome.status === 'canary' ? 'info' : outcome.status === 'partial' ? 'warn' : 'error');
  runContext.clear();
  await db.tx(async (tx: any) => {
    for (const m of outcome.measures) await persistMeasure(tx, run_id, m); // again: covers one whose write above failed
    await tx.run(UPDATE('jod.load.Runs').set({ status: outcome.status, problem: outcome.problem, finished_at: new Date().toISOString() }).where({ run_id }));
    await tx.run(DELETE.from('jod.load.RunLock').where({ name: 'run', run_id }));
  });
  return outcome;
}

/** Start and finish a run in one call (tests, scripts). */
export async function runNow(db: any, requested_by: string, config: RunConfig): Promise<RunOutcome> {
  const run_id = await startRun(db, requested_by, config.load.year ?? '2025',
    { planned_measures: config.load.canaryCompany ? [] : (config.measures?.length ? config.measures : undefined) });
  return executeRun(db, run_id, config);
}

/**
 * Fails runs still marked `running` and frees their locks. Which runs is the caller's choice, so several app instances and a
 * separate worker can share the lock safely:
 * - `staleOnly` (start-up): only runs whose lock is gone or whose heartbeat is older than the expiry. A live run on another instance is untouched.
 * - `owner` (crash handler): only the runs this process started.
 * - neither: every running run (tests, and a deliberate reset by an operator).
 */
export async function failInterruptedRuns(db: any, problem = 'Interrupted: the app stopped or restarted while this run was going. Start a new run.',
  scope: { staleOnly?: boolean; owner?: string; now?: number } = {}): Promise<string[]> {
  const { SELECT, UPDATE, DELETE } = (cds as any).ql;
  return db.tx(async (tx: any) => {
    const running: any[] = await tx.run(SELECT.from('jod.load.Runs').columns('run_id', 'owner', 'heartbeat_at').where({ status: 'running' }));
    const locks: any[] = await tx.run(SELECT.from('jod.load.RunLock'));
    const failed: string[] = [];
    for (const { run_id, owner, heartbeat_at } of running) {
      const lock = locks.find((l) => l.run_id === run_id);
      if (scope.owner !== undefined && owner !== scope.owner) continue;
      if (scope.staleOnly && lock && !isStale(lock, { heartbeat_at }, scope.now)) continue;
      await tx.run(UPDATE('jod.load.Runs').set({ status: 'failed', problem: problem.slice(0, 500), finished_at: new Date().toISOString() }).where({ run_id }));
      await tx.run(DELETE.from('jod.load.RunLock').where({ name: 'run', run_id }));
      failed.push(run_id);
    }
    // A lock whose run is not running at all (finished or never recorded) holds nothing: free it when it is stale or we are resetting everything.
    if (!scope.owner) {
      for (const lock of locks) {
        if (running.some((r) => r.run_id === lock.run_id)) continue;
        if (!scope.staleOnly || isStale(lock, null, scope.now)) await tx.run(DELETE.from('jod.load.RunLock').where({ name: 'run', run_id: lock.run_id }));
      }
    }
    return failed;
  });
}

/**
 * Start-up step 2 (slow, run in the background): removes the RAW rows of every load that never got its `Loads` row, i.e. a load
 * that was cut off. Finds them by scanning RAW itself, so it also covers a run from before `loading_id` existed. A load that a
 * run in progress is writing is registered in `Runs.loading_id` before its first RAW write and is never touched.
 */
export async function discardOrphanLoads(db: any): Promise<string[]> {
  const { SELECT, UPDATE } = (cds as any).ql;
  const found = new Set<string>();
  const counts = new Map<string, string[]>(); // load id -> "TABLE rows", for the log before anything is deleted
  for (const [name, def] of Object.entries<any>(db.model.definitions)) {
    if (!name.startsWith('jod.raw.') || name === 'jod.raw.Loads' || def.kind !== 'entity') continue;
    for (const row of await selectRows(db, `SELECT load_id, COUNT(*) AS n FROM ${name.replaceAll('.', '_')} GROUP BY load_id`, ['load_id', 'n'])) {
      const id = String(row.load_id ?? '');   // an empty load id is a real case (rows copied in by hand), not a missing column
      found.add(id);
      const entry = `${name.slice(8)} ${Number(row.n)}`; const list = counts.get(id); if (list) list.push(entry); else counts.set(id, [entry]);
    }
  }
  // Order matters (B2). The live runs are read FIRST, then the finished loads: a run that ends in between was live when we looked, or its
  // Loads row (written before the run ends) is there when we read it. The other way round, a run could end between the two reads and be seen as neither.
  // A load that started during the scan registered itself before its first write, so it shows as live.
  const live = new Set((await db.run(SELECT.from('jod.load.Runs').columns('loading_id').where({ status: 'running' }))).map((r: any) => r.loading_id));
  // A cut-off load that can still be resumed (header `loading`, started within 24 hours) is kept for the resume; older ones go.
  const headers: any[] = await db.run(SELECT.from('jod.load.LoadHeader').columns('load_id', 'started_at', 'state', 'plan'));
  const finished = new Set((await db.run(SELECT.from('jod.raw.Loads').columns('load_id'))).map((r: any) => r.load_id));
  // (A load made by an older planner version is not resumable, see findResumable, so it goes too.)
  const resumable = new Set(headers.filter((h) => h.state === 'loading' && h.plan === planSignature(PLANS) && Date.now() - new Date(h.started_at).getTime() <= RESUME_WINDOW_MS).map((h) => h.load_id));
  // A header that says `complete` is a load that is finishing (or finished): never removed, whatever the Loads row says at this moment.
  const finishing = new Set(headers.filter((h) => h.state === 'complete').map((h) => h.load_id));
  const state = new Map<string, string>(headers.map((h) => [h.load_id, h.state]));
  const removed: string[] = [];
  for (const id of [...found].filter((id) => !finished.has(id) && !live.has(id) && !resumable.has(id))) {
    // Only loads this app made (a UUID) are removed. Anything else in RAW (a copy made by hand, an empty id) is left and logged.
    if (!/^[0-9a-f-]{36}$/.test(id)) {
      (cds as any).log('run').warn(`Leaving RAW rows with load id "${id}" alone: not a load id this app made (${counts.get(id)?.join(', ')})`);
      continue;
    }
    if (finishing.has(id)) {
      (cds as any).log('run').warn(`Leaving load ${id} alone: its header says complete (it is finishing, or its Loads row is still to come) (${counts.get(id)?.join(', ')})`);
      continue;
    }
    // Claim the load on its header before deleting anything: compare-and-set on the state we read. The finish of a load does the same
    // from `loading` to `complete`, so exactly one of the two wins. (A load with no header at all is from before headers existed.)
    if (state.has(id) && !(await db.run(UPDATE('jod.load.LoadHeader').set({ state: 'discarded' }).where({ load_id: id, state: state.get(id) })))) {
      (cds as any).log('run').warn(`Leaving load ${id} alone: its header changed while the clean-up was looking at it`);
      continue;
    }
    (cds as any).log('run').warn(`Removing unfinished load ${id} from RAW (no Loads row): ${counts.get(id)?.join(', ')}`);
    await discardLoad(db, id);
    removed.push(id);
  }
  return removed;
}

/**
 * Keeps sweeping after start-up: every minute, runs whose heartbeat stopped (a process killed hard, a restart inside the 5-minute expiry)
 * are failed and their locks freed, then their half-loaded RAW rows are removed in the background. Without this, a run killed just before a
 * restart would stay `running` for ever, because the start-up check alone finds it still fresh. Returns the function that stops it.
 */
export function startSweeper(db: any, intervalMs = 60_000): () => void {
  const log = (cds as any).log('run');
  let busy = false;
  const sweep = async () => {
    if (busy) return;
    busy = true;
    try {
      const failed = await failInterruptedRuns(db, undefined, { staleOnly: true });
      if (failed.length) {
        log.warn(`Sweep: marked ${failed.length} run(s) failed (no heartbeat) and freed the lock`);
        discardOrphanLoads(db).then((ids) => log.info(`Sweep: removed ${ids.length} unfinished load(s) from RAW`), (error: unknown) => log.error('Sweep: removing unfinished loads failed', error));
      }
    } catch (error) {
      log.error('Sweep of stale runs failed', error);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void sweep(); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
