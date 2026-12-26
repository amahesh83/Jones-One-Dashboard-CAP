// Re-runs the EUR checks of every live measure whose EUR status holds a failed row, on the lines already stored.
// It rebuilds no line, reads no SAP data and changes no figure: for each such version it replaces that version's
// status rows with the answer of the checks. This repairs a live version whose checks failed for a database reason
// (for example a query HANA refused) without a full load or rebuild, which skip live measures. Run it as a one-off task:
//   cf run-task jod-srv --command "node load/eur-recheck.ts"
// It prints aggregate states per measure and rate type only: no amounts and no business rows.
// Exit code 0 when done; non-zero only on a crash.
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { stageAllocationEur } from '../srv/allocation-publish.ts';
import { stageCommitmentAgeingEur } from '../srv/commitment-ageing-eur.ts';
import { stageFiscalPeriodsEur } from '../srv/fiscal-publish.ts';
import { stageIncompleteOriginEur } from '../srv/incomplete-origin-publish.ts';
import { stageIntercompanyEur } from '../srv/intercompany-publish.ts';
import { stageLifecycleEur } from '../srv/lifecycle-publish.ts';
import { stageOpenCommitmentEur } from '../srv/open-commitment-eur.ts';
import { stagePaidEur } from '../srv/paid-eur.ts';
import { stagePayablesAgeingEur } from '../srv/payables-ageing-eur.ts';
import { stagePeopleEur } from '../srv/people-eur.ts';
import { stageCommittedEur, stageInvoicedEur } from '../srv/publish.ts';
import { stageReceivedEur } from '../srv/received-eur.ts';

export type StageEur = (db: any, version: number, load_id: string) => Promise<void>;

/**
 * The measures whose EUR checks run over stored lines (srv/eur-stage.ts). The other measures are left alone:
 * down-payment-chains builds its EUR in srv/eur-dpc.ts (not stageEurLines); po-counts, invoice-timing,
 * recoverable-money and project-costs have no EUR staging.
 */
export const STAGE_EUR: Record<string, StageEur> = {
  allocation: stageAllocationEur,
  'commitment-ageing': stageCommitmentAgeingEur,
  committed: stageCommittedEur,
  'fiscal-periods': stageFiscalPeriodsEur,
  'incomplete-origin': stageIncompleteOriginEur,
  intercompany: stageIntercompanyEur,
  invoiced: stageInvoicedEur,
  lifecycle: stageLifecycleEur,
  'open-commitment': stageOpenCommitmentEur,
  paid: stagePaidEur,
  'payables-ageing': stagePayablesAgeingEur,
  people: stagePeopleEur,
  received: stageReceivedEur,
};

const states = (rows: any[]): string => (rows.length ? [...rows]
  .sort((a, b) => String(a.rate_type).localeCompare(String(b.rate_type)))
  .map((row) => `${row.rate_type} ${row.state}`).join(', ') : 'no status');

/**
 * Rechecks every active version whose measure has staged EUR checks and at least one failed EurStatus row.
 * Each measure's status rows are replaced in one transaction; nothing else is written.
 */
export async function recheckEur(db: any, stages: Record<string, StageEur> = STAGE_EUR): Promise<string[]> {
  const { SELECT, DELETE } = (cds as any).ql;
  const active = [...await db.run(SELECT.from('jod.mart.Active').columns('measure', 'version'))]
    .sort((a: any, b: any) => String(a.measure).localeCompare(String(b.measure)));
  const lines: string[] = [];
  for (const row of active) {
    const measure = String(row.measure);
    const version = Number(row.version);
    const stage = stages[measure];
    if (!stage) {
      lines.push(`${measure} v${version}: left alone (no staged EUR checks)`);
      continue;
    }
    const [batch] = await db.run(SELECT.from('jod.mart.Versions').columns('load_id').where({ measure, version }));
    if (!batch?.load_id) {
      lines.push(`${measure} v${version}: left alone (version not found)`);
      continue;
    }
    const current = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure, version }));
    if (!current.some((entry: any) => entry.state === 'failed')) {
      lines.push(`${measure} v${version}: unchanged (${states(current)})`);
      continue;
    }
    await db.tx(async (tx: any) => {
      await tx.run(DELETE.from('jod.mart.EurStatus').where({ measure, version }));
      await stage(tx, version, String(batch.load_id));
    });
    const after = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure, version }));
    lines.push(`${measure} v${version}: rechecked (${states(after)})`);
  }
  return lines;
}

// Development has db/ sources; the packaged production app (gen/srv) has srv/csn.json and no db/ folder.
async function loadModel(): Promise<any> {
  try {
    return await (cds as any).load('db');
  } catch (error) {
    if ((error as any)?.code !== 'MODEL_NOT_FOUND') throw error;
    return await (cds as any).load('srv');
  }
}

export async function main(): Promise<number> {
  (cds as any).model = (cds as any).compile.for.nodejs(await loadModel());
  const db = await (cds as any).connect.to('db');
  db.model ??= (cds as any).model;
  const lines = await recheckEur(db);
  if (lines.length) process.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`EUR recheck crashed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
