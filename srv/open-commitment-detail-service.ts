// `explore` of the drill-down (docs/drill-down-pilot-contract.md, sections 4 and 5): the totals and the first page of
// order lines, without filters or later pages so far. The order of
// checks is that of section 5.1. The reads are made in short transactions of their own, so that no database connection
// is held while the line proof is awaited.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { checkStillAllowed, noStore } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { failedCondition, proofFor, type ClickedGroup, type Proof } from './open-commitment-detail-check.ts';
import { openOfLine } from './measures/commitmentAgeing.ts';
import { compareDecimal, parseDecimal } from './measures/decimal.ts';
import { poLedgerLines } from './po-ledger.ts';
import { chosenCompanies, namesAllowed, refuse } from './scope.ts';

const LINES = 'jod.mart.CommitmentAgeingLines';
const GROUPS = 'jod.mart.OpenCommitmentGroups';
// PROPOSED in the contract.
const PAGE = 50;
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

// One page of the group's lines: the published open amounts, and beside them what the ledger rules give for these lines
// only. `null` when the ledger refuses a line or gives another open amount than the published one, on either basis: then
// no rows may be sent.
async function pageOfLines(db: any, user: any, pinned: { load_id: string; version: number }, group: ClickedGroup,
  text: (value: unknown) => string): Promise<Record<string, unknown>[] | null> {
  const { SELECT } = (cds as any).ql;
  const { company_code, basis, currency, category } = group;
  const [currencyColumn, amountColumn] = basis === 'LOCAL'
    ? ['currency_local', 'open_local'] : ['currency_document', 'open_document'];
  const stored: any[] = await db.run(SELECT.from(LINES)
    .where({ version: pinned.version, company_code, [currencyColumn]: currency, category, [amountColumn]: { '!=': 0 } })
    .orderBy('document_key', 'line_key').limit(PAGE));
  if (!stored.length) return [];

  const ledger = await poLedgerLines(db, pinned.load_id, stored);
  if (ledger.refused.length || ledger.excluded.length) return null;
  const [coverage] = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage')
    .where({ version: pinned.version, company_code }));
  const rules = { categories: JSON.parse(coverage.categories), included_states: JSON.parse(coverage.included_states) };
  const id = (row: { document_key: string; line_key: string }) => `${row.document_key}\0${row.line_key}`;
  const worked = new Map(ledger.lines.map((line) => [id(line), line]));

  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id: pinned.load_id }));
  const rawKey = { load_id: load.load_id, source: load.source, MANDT: load.client };
  const orders: any[] = await db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'LIFNR', 'EKGRP')
    .where({ ...rawKey, EBELN: { in: [...new Set(stored.map((row) => row.document_key))] } }));
  const order = new Map(orders.map((row) => [row.EBELN, row]));
  const named = namesAllowed(user);
  const suppliers = [...new Set(orders.map((row) => row.LIFNR).filter(Boolean))];
  const names = new Map<string, string>(named && suppliers.length ? (await db.run(SELECT.from('jod.raw.LFA1')
    .columns('LIFNR', 'NAME1').where({ ...rawKey, LIFNR: { in: suppliers } }))).map((row: any) => [row.LIFNR, row.NAME1]) : []);

  const equal = (left: ReturnType<typeof parseDecimal>, right: unknown) => compareDecimal(left, parseDecimal(String(right))) === 0;
  const rows: Record<string, unknown>[] = [];
  for (const row of stored) {
    const line = worked.get(id(row));
    // Without the history there is no amount to compare: the proof has checked this line already.
    if (!ledger.tooMuchHistory) {
      const open = line && openOfLine(line, rules);
      if (!open || !equal(open.document, row.open_document) || !equal(open.local, row.open_local)) return null;
    }
    const { LIFNR, EKGRP } = order.get(row.document_key) ?? {};
    const of = basis === 'LOCAL' ? 'local' : 'document';
    rows.push({
      row_key: `${company_code}/${row.document_key}/${row.line_key}`,
      document_key: row.document_key, line_key: row.line_key,
      document_date: row.document_date, age_days: row.age_days, bucket: row.bucket,
      currency, open: text(row[amountColumn]),
      ordered: line ? text(line[`net_${of}`]) : null,
      received: line ? text(line[`received_${of}`]) : null,
      invoiced: line ? text(line[`invoiced_${of}`]) : null,
      supplier_code: LIFNR ?? null, purchasing_group: EKGRP ?? null,
      ...(named ? { supplier_name: names.get(LIFNR) ?? null } : {}),
      delivery_completed: line ? line.delivery_completed === 'Y' : null,
      final_invoice: line ? line.final_invoice === 'Y' : null,
      invoice_expected: line ? line.invoice_expected === 'Y' : null,
      return_item: line ? line.return_item === 'Y' : null,
      row_check: line ? true : null,
    });
  }
  return rows;
}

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
    const page = population ? await pageOfLines(tx, req.user, ageing!, group, text) : null;
    // A row that does not agree with its published line ends what the proof said (contract section 2.1).
    if (population && !page) proof!.contradict();

    // Step 9, after the last read: the companies and the role are still held, and both versions are still live.
    await checkStillAllowed(tx, req.user, companies, 'Your access changed while this was being read');
    const now = [await live(tx, 'open-commitment'), await live(tx, 'commitment-ageing')];
    if (now[0]?.version !== open.version || now[1]?.version !== ageing?.version) changed();
    // Step 10: the audit row, with names only: no amount, number or search text.
    await recordQuery(tx, req.user.id, 'OpenCommitmentDetailService.explore', JSON.stringify({ companies, company_code,
      version: open.version, detail_version: ageing?.version ?? null, filters: [] }));
    // Still proven now, with nothing left to wait for: a result that expired or was contradicted proves nothing.
    const ties = !!page && proof!.outcome() === 'PASSED';
    const rows = ties ? Number(population.lines) : null;
    const total = ties ? text(population.total) : null;
    return {
      state: !ties ? 'WAITING' : rows ? 'READY' : 'NO_ROWS',
      version: open.version, detail_version: ageing?.version ?? null, published_at: open.published_at,
      parent_total: parent ? text(parent.open_commitment) : null,
      population_total: total, population_rows: rows, filtered_total: total, filtered_rows: rows, ties,
      rows: ties ? page : [],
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
