// Building a measure again on a load that is already kept (a measure failed or was refused, the code was fixed, the data is fine).
// A load can be staged once per measure (jod.mart.Versions is unique on measure + load_id), so before a measure is built again
// what its earlier attempt left behind must go: the CORE rows of that load and the failed or never-live version. A version that is
// live, or was ever live, is never touched: that measure is left as it is and not built again.
import cds from '@sap/cds';

/** The CORE tables each measure fills for a load (all keyed by load_id). A test checks that every CORE table is listed once. */
export const CORE_TABLES: Record<string, string[]> = {
  'invoiced': ['InvoiceLines', 'InvoiceNotes'],
  'fiscal-periods': ['FiscalPeriodCalendar', 'FiscalPeriodTotals', 'FiscalPeriodTotalsEur'],
  'committed': ['CommittedLines', 'CommittedCoverage'],
  'received': ['ReceivedEvents'],
  'open-commitment': ['OpenCommitmentEurLines', 'OpenCommitmentGroups', 'OpenCommitmentGroupsEur'],
  'commitment-ageing': ['CommitmentAgeingCoverage', 'CommitmentAgeingGroups', 'CommitmentAgeingGroupsEur', 'CommitmentAgeingLines'],
  'po-counts': ['PoCountCoverage', 'PoCountGroups', 'VendorPoCountGroups'],
  'allocation': ['AllocationCoverage', 'AllocationGroups', 'AllocationLines', 'AllocationEurLines', 'AllocationGroupsEur'],
  'lifecycle': ['LifecycleStatusGroups', 'LifecycleDownPayments', 'LifecycleLines', 'LifecycleStatusGroupsEur'],
  'invoice-timing': ['TimingCoverage', 'TimingGroups', 'TimingPairs'],
  'down-payment-chains': ['DpcCoverage', 'DpcGroups', 'DpcChains', 'DpcGroupKeys', 'DpcChainKeys', 'DpcChainsEur', 'DpcGroupsEur'],
  'paid': ['PaidLines'],
  'intercompany': ['IntercompanyLines', 'IntercompanyAccounts', 'IntercompanyLinks', 'IntercompanyPairs', 'IntercompanyPoints',
    'IntercompanyExcluded', 'IntercompanyPartners', 'IntercompanyBuilds'],
  'incomplete-origin': ['IncompleteOriginGroups', 'IncompleteOriginDetails', 'IncompleteOriginCoverage', 'IncompleteOriginScope',
    'IncompleteOriginGroupsEur'],
  'payables-ageing': ['PayablesAgeGroups', 'PayablesAgeCoverage', 'PayablesAgeEurLines', 'PayablesAgeGroupsEur'],
  'project-costs': ['ProjectCostLines', 'ProjectCostTotals', 'ProjectCostElements', 'ProjectCostBuilds', 'ProjectCostOtherPostings'],
  'recoverable-money': ['RecoverableCoverage', 'RecoverableTotals', 'RecoverableDuplicates', 'RecoverableCredits', 'RecoverableAdvances'],
  'people': ['PeopleGroups', 'PeopleEurLines', 'PeopleGroupsEur', 'PeopleCreatorGroupsEur', 'PeopleCreatorGroups', 'PeopleCreatorNames', 'PeopleCreatorEmails', 'PeopleCoverage'],
};
/** Tables shared by several measures, whose rows carry the measure name (cleared by measure, not by table). */
export const SHARED_CORE_TABLES = ['LedgerNotes', 'DataNotes', 'EurRatesUsed', 'EurGaps'];

/** Measures built from another measure's CORE rows of the same load: they are rebuilt together with it, so their totals stay in step. */
export const DEPENDENTS: Record<string, string[]> = { invoiced: ['fiscal-periods', 'incomplete-origin'], paid: ['intercompany'] };

export interface Cleared { cleared: boolean; reason: string }

/** Why a measure's version on this load cannot be touched (it is live, or was), or null. */
async function frozenReason(tx: any, load_id: string, measure: string): Promise<{ reason: string; staged: any } | { reason: null; staged: any }> {
  const { SELECT } = (cds as any).ql;
  const [staged] = await tx.run(SELECT.from('jod.mart.Versions').where({ measure, load_id }));
  if (!staged) return { reason: null, staged };
  const [active] = await tx.run(SELECT.from('jod.mart.Active').where({ measure }));
  const [moved] = await tx.run(SELECT.from('jod.mart.ActiveHistory').columns('seq').where({ measure, version: staged.version }));
  if (active?.version === staged.version || active?.previous === staged.version || moved) {
    return { reason: `Version ${staged.version} on this load is live or was live`, staged };
  }
  return { reason: null, staged };
}

/**
 * Which of the wanted measures are built again, and which are left alone and why. A measure that is live (or was) on this load is left
 * alone. A measure with a dependent (fiscal periods are built from the invoice lines) is rebuilt together with it (the dependent is added), and is
 * left alone when that dependent is live: rebuilding only one of them would put two sets of totals from different builds side by side.
 * `ordered` is the build order of all measures; `wanted` empty means all of them.
 */
export async function planRebuild(db: any, load_id: string, ordered: string[], wanted: string[] = []): Promise<{ run: string[]; skipped: { measure: string; reason: string }[] }> {
  const chosen = new Set(wanted.length ? wanted : ordered);
  const run: string[] = [];
  const skipped: { measure: string; reason: string }[] = [];
  await db.tx(async (tx: any) => {
    // In build order, so a measure that is rebuilt has already pulled its dependents in by the time they come up.
    for (const measure of ordered) {
      if (!chosen.has(measure)) continue;
      const own = await frozenReason(tx, load_id, measure);
      if (own.reason) { skipped.push({ measure, reason: own.reason }); continue; }
      let blocked: string | undefined;
      for (const dependent of DEPENDENTS[measure] ?? []) {
        if ((await frozenReason(tx, load_id, dependent)).reason) blocked = dependent;
      }
      if (blocked) skipped.push({ measure, reason: `${blocked} is live on this load and was built from the same lines` });
      else { run.push(measure); for (const dependent of DEPENDENTS[measure] ?? []) chosen.add(dependent); }
    }
  });
  return { run, skipped };
}

/**
 * Removes what an earlier, unpublished attempt of `measure` left for `load_id`. Returns cleared false (and does nothing) when that
 * measure has a version on this load that is live or ever was: it stays as it is. A failed or never-live version is not deleted but
 * retired: its load id is replaced (`~<version>~...`), so the version number keeps meaning that attempt (run history points at it)
 * and the next build gets a new number.
 */
export async function clearUnpublished(db: any, load_id: string, measure: string): Promise<Cleared> {
  const { UPDATE, DELETE } = (cds as any).ql;
  if (!/^[0-9a-f-]{36}$/.test(load_id)) throw new Error('Not a load id');
  const tables = CORE_TABLES[measure];
  if (!tables) throw new Error(`Unknown measure: ${measure}`);
  return db.tx(async (tx: any) => {
    const { reason, staged } = await frozenReason(tx, load_id, measure);
    if (reason) return { cleared: false, reason };
    if (staged) {
      await tx.run(UPDATE('jod.mart.Versions').set({ load_id: `~${staged.version}~${load_id}`.slice(0, 36) }).where({ measure, version: staged.version }));
    }
    for (const table of tables) await tx.run(DELETE.from(`jod.core.${table}`).where({ load_id }));
    for (const table of SHARED_CORE_TABLES) await tx.run(DELETE.from(`jod.core.${table}`).where({ load_id, measure }));
    return { cleared: true, reason: staged ? `Retired ${staged.status} version ${staged.version}` : 'No earlier version' };
  });
}
