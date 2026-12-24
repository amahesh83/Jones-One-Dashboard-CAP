// `explore` of the drill-down (docs/drill-down-pilot-contract.md, sections 4 and 5), totals only so far. The order of
// checks is that of section 5.1. The reads are made in short transactions of their own, so that no database connection
// is held while the line proof is awaited.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { checkStillAllowed, noStore } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { failedCondition, proofFor, type ClickedGroup, type Proof } from './open-commitment-detail-check.ts';
import { chosenCompanies, refuse } from './scope.ts';

const LINES = 'jod.mart.CommitmentAgeingLines';
const GROUPS = 'jod.mart.OpenCommitmentGroups';
// PROPOSED in the contract: how long a request waits for a proof that is running.
const proofWait = (): number => (cds as any).env.jod?.proof_wait_ms ?? 5000;

interface Live { version: number; load_id: string; published_at: string }

async function live(db: any, measure: string): Promise<Live | null> {
  const { SELECT } = (cds as any).ql;
  // One read for the version and the time it went live.
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
  if (!active) return null;
  const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure, version: active.version }));
  return { version: active.version, load_id: batch.load_id, published_at: active.changed_at };
}

const wholeNumber = (value: unknown) => Number.isInteger(value);

// Step 2: the input allow-list. CAP refuses a field the action does not declare.
function checkInput(data: any): void {
  const bad = () => refuse(400, 'This request is not accepted');
  if (!['DOCUMENT', 'LOCAL'].includes(data.basis) || !/^[A-Z]{3}$/.test(data.currency ?? '') || data.category !== 'PO') bad();
  if (!wholeNumber(data.expected_version)) bad();
  if (data.expected_detail_version !== undefined && data.expected_detail_version !== null
    && !wholeNumber(data.expected_detail_version)) bad();
}

const changed = () => refuse(409, 'The data has changed since this view was loaded; refresh to continue', 'VersionChanged');

async function explore(req: any): Promise<Record<string, unknown>> {
  const { SELECT } = (cds as any).ql;
  const db = (cds as any).db;
  const data = req.data;
  const { company_code, basis, currency, category } = data;
  const read = <T>(work: (tx: any) => Promise<T>): Promise<T> => db.tx(work);

  // Steps 1 to 5 up to P5.
  const pinned = await read(async (tx) => {
    const companies = await chosenCompanies(tx, req.user.id, data.companies);
    if (typeof company_code !== 'string' || !companies.includes(company_code)) refuse(403, 'No access to a chosen company');
    checkInput(data);
    const open = await live(tx, 'open-commitment');
    const [held] = open ? await tx.run(SELECT.from('jod.mart.ControlTotals').columns('company_code')
      .where({ measure: 'open-commitment', version: open.version, company_code }).limit(1)) : [];
    if (!open || !held) refuse(424, 'Open-commitment has not been published for this selection', 'SourceNotPublished');
    const ageing = await live(tx, 'commitment-ageing');
    if (data.expected_version !== open!.version) changed();
    const expected = data.expected_detail_version;
    if (expected !== undefined && expected !== null && expected !== ageing?.version) changed();
    const group: ClickedGroup = { company_code, basis, currency, category, open: open!, ageing };
    return { companies, open: open!, ageing, group, failed: await failedCondition(tx, group) };
  });
  const { companies, open, ageing, group } = pinned;

  // Step 5, the proof of P6 to P8: started by the first request that needs it, awaited for a short while.
  let proof: Proof | null = null;
  if (!pinned.failed && ageing) {
    proof = await proofFor(db, { ...group, ageing });
    if (proof.outcome() === 'RUNNING') {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([proof.done, new Promise((resolve) => { timer = setTimeout(resolve, proofWait()); })]);
      clearTimeout(timer);
    }
  }

  return read(async (tx) => {
    const [load] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: open.load_id }));
    const tcurx = await tx.run(SELECT.from('jod.raw.TCURX').where({ load_id: load.load_id }));
    const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
    const text = (value: unknown) => formatAmount(String(value ?? '0'), currency, decimals);
    const [parent] = await tx.run(SELECT.from(GROUPS)
      .where({ version: open.version, basis, company_code, currency, category }));
    const [currencyColumn, amountColumn] = basis === 'LOCAL'
      ? ['currency_local', 'open_local'] : ['currency_document', 'open_document'];
    const [population] = proof?.outcome() === 'PASSED' ? await tx.run(SELECT.from(LINES)
      .columns({ func: 'count', args: [{ val: 1 }], as: 'lines' }, { func: 'sum', args: [{ ref: [amountColumn] }], as: 'total' })
      .where({ version: ageing!.version, company_code, [currencyColumn]: currency, category, [amountColumn]: { '!=': 0 } })) : [];

    // Step 9, after the last read: the companies and the role are still held, and both versions are still live.
    await checkStillAllowed(tx, req.user, companies, 'Your access changed while this was being read');
    const now = [await live(tx, 'open-commitment'), await live(tx, 'commitment-ageing')];
    if (now[0]?.version !== open.version || now[1]?.version !== ageing?.version) changed();
    // Step 10: the audit row, with names only: no amount, number or search text.
    await recordQuery(tx, req.user.id, 'OpenCommitmentDetailService.explore', JSON.stringify({ companies, company_code,
      version: open.version, detail_version: ageing?.version ?? null, filters: [] }));
    // Still proven now, with nothing left to wait for: a result that expired or was contradicted proves nothing.
    const ties = !!population && proof!.outcome() === 'PASSED';
    const rows = ties ? Number(population.lines) : null;
    const total = ties ? text(population.total) : null;
    return {
      state: !ties ? 'WAITING' : rows ? 'READY' : 'NO_ROWS',
      version: open.version, detail_version: ageing?.version ?? null, published_at: open.published_at,
      parent_total: parent ? text(parent.open_commitment) : null,
      population_total: total, population_rows: rows, filtered_total: total, filtered_rows: rows, ties,
    };
  });
}

export default class OpenCommitmentDetailService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('explore', (req: any) => {
      // Before anything can refuse: neither an answer nor a refusal is kept by the browser.
      noStore();
      return explore(req);
    });
    return super.init();
  }
}
