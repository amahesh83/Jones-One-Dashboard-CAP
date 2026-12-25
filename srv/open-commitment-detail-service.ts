// The drill-down below an Open Commitment total (docs/drill-down-pilot-contract.md, sections 4 and 5): `explore` gives
// the totals and a page of order lines, `document` one line, `history` its receipts and invoices. The order of checks
// is that of section 5.1.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { COLUMN, eurSource, type LineAmounts } from './eur.ts';
import type { RateType } from './group-currency.ts';
import { EUR_LINES, eurAmountsOf, eurParent, eurRates, eurSum, eurText } from './open-commitment-detail-eur.ts';
import { checkStillAllowed, noStore } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { failedCondition, proofFor, type ClickedGroup, type Proof } from './open-commitment-detail-check.ts';
import { badRequest, changed, historyInOrder, historyMarkerAfter, historySelectionOf, inOrder, markerAfter, matching,
  rowAfter, selectionOf, type HistorySelection, type Selection, type View } from './open-commitment-detail-query.ts';
import { openOfLine } from './measures/commitmentAgeing.ts';
import { compareDecimal, parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { poLedgerLines } from './po-ledger.ts';
import { loadYearFor, parseRawAmount, rawCurrencyPlaces } from './problem-values.ts';
import { chosenCompanies, namesAllowed, refuse } from './scope.ts';
import { tcurxCompleteForLoad } from './source-values.ts';

const LINES = 'jod.mart.CommitmentAgeingLines';
const GROUPS = 'jod.mart.OpenCommitmentGroups';
// The most delivery dates, and account assignments, of one line in an answer.
const LIST = 100;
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

// Step 2: the input allow-list, of the clicked group and both versions. CAP refuses a field an action does not declare.
function checkGroup(data: any, mayLackDetailVersion: boolean): void {
  // In EUR the figure is a company and a category; basis and currency are not read.
  const eur = eurAsked(data.currency_view);
  if (!eur && (!['DOCUMENT', 'LOCAL'].includes(data.basis) || !/^[A-Z]{3}$/.test(data.currency ?? ''))) badRequest();
  if (data.category !== 'PO') badRequest();
  // A later page says which rate type its first one had.
  if (eur && data.marker && !data.expected_rate_type) badRequest();
  if (!wholeNumber(data.expected_version)) badRequest();
  if (!(mayLackDetailVersion || wholeNumber(data.expected_detail_version))) badRequest();
}

// What the ledger rules give for stored lines, each with its order: RAW of the lines' own load, source and client, and
// only for these lines. `null` when the ledger refuses a line, an order is not the clicked company's, or the open
// amount differs from the published one on either basis: then nothing about these lines may be sent.
async function workedFor(db: any, user: any, pin: Pinned, stored: any[]) {
  const { SELECT } = (cds as any).ql;
  const { load_id, version } = pin.ageing!;
  const { company_code } = pin.group;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  const rawKey = { load_id: load.load_id, source: load.source, MANDT: load.client };
  const orders: any[] = await db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'LIFNR', 'EKGRP')
    .where({ ...rawKey, BUKRS: company_code, EBELN: { in: [...new Set(stored.map((row) => row.document_key))] } }));
  const order = new Map(orders.map((row) => [row.EBELN, row]));
  if (stored.some((row) => !order.has(row.document_key))) return null;

  const ledger = await poLedgerLines(db, load_id, stored);
  if (ledger.refused.length || ledger.excluded.length) return null;
  const [coverage] = await db.run(SELECT.from('jod.mart.CommitmentAgeingCoverage').where({ version, company_code }));
  const rules = { categories: JSON.parse(coverage.categories), included_states: JSON.parse(coverage.included_states) };
  const id = (row: { document_key: string; line_key: string }) => `${row.document_key}\0${row.line_key}`;
  const lines = new Map(ledger.lines.map((line) => [id(line), line]));
  const equal = (left: ReturnType<typeof parseDecimal>, right: unknown) => compareDecimal(left, parseDecimal(String(right))) === 0;
  // Without the history there is no amount to compare: the proof has checked these lines already.
  for (const row of ledger.tooMuchHistory ? [] : stored) {
    const line = lines.get(id(row));
    const open = line && openOfLine(line, rules);
    if (!open || !equal(open.document, row.open_document) || !equal(open.local, row.open_local)) return null;
  }

  const named = namesAllowed(user);
  const suppliers = [...new Set(orders.map((row) => row.LIFNR).filter(Boolean))];
  const names = new Map<string, string>(named && suppliers.length ? (await db.run(SELECT.from('jod.raw.LFA1')
    .columns('LIFNR', 'NAME1').where({ ...rawKey, LIFNR: { in: suppliers } }))).map((row: any) => [row.LIFNR, row.NAME1]) : []);

  return {
    rawKey,
    lineOf: (row: any) => lines.get(id(row)),
    // What the row says about the line apart from its amounts.
    about(row: any): Record<string, unknown> {
      const line = lines.get(id(row));
      const { LIFNR, EKGRP } = order.get(row.document_key);
      return {
        row_key: `${company_code}/${row.document_key}/${row.line_key}`,
        document_key: row.document_key, line_key: row.line_key,
        document_date: row.document_date, age_days: row.age_days, bucket: row.bucket,
        supplier_code: LIFNR ?? null, purchasing_group: EKGRP ?? null,
        ...(named ? { supplier_name: names.get(LIFNR) ?? null } : {}),
        delivery_completed: line ? line.delivery_completed === 'Y' : null,
        final_invoice: line ? line.final_invoice === 'Y' : null,
        invoice_expected: line ? line.invoice_expected === 'Y' : null,
        return_item: line ? line.return_item === 'Y' : null,
      };
    },
  };
}

// The amounts of one line on one basis. Without the ledger line, the published open amount alone.
function amountsOf(row: any, line: any, basis: string, text: Text): Record<string, unknown> {
  const of = basis === 'LOCAL' ? 'local' : 'document';
  const currency = row[`currency_${of}`];
  return {
    currency, open: text(row[`open_${of}`], currency),
    ordered: line ? text(line[`net_${of}`], currency) : null,
    received: line ? text(line[`received_${of}`], currency) : null,
    invoiced: line ? text(line[`invoiced_${of}`], currency) : null,
    row_check: line ? true : null,
  };
}

type Text = (value: unknown, currency: string) => string;

// Exact amount text in the currency's own places, from the load's currency table.
async function textOf(db: any, load_id: string): Promise<Text> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source }));
  const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  return (value, currency) => formatAmount(String(value ?? '0'), currency, decimals);
}

interface Pinned {
  companies: string[]; open: Live; ageing: Live | null; group: ClickedGroup; proof: Proof | null; eur: RateType | null;
}

const columnsOf = (basis: string) => (basis === 'LOCAL'
  ? ['currency_local', 'open_local'] : ['currency_document', 'open_document']) as [string, string];

// Steps 1 to 5: who asks for what, the two versions as they are now, and whether the group is proven for them. The
// reads are made in a short transaction, so that no database connection is held while the proof is awaited.
async function pinned(req: any, checkInput: (data: any) => void): Promise<Pinned> {
  const { SELECT } = (cds as any).ql;
  const db = (cds as any).db;
  const data = req.data;
  const { company_code, basis, currency, category } = data;

  const read = await db.tx(async (tx: any) => {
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
    let eur: RateType | null = null;
    if (eurAsked(data.currency_view)) {
      eur = await rateType(tx);
      checkRateType(data.expected_rate_type, eur);
      await eurState(tx, 'open-commitment', open!.version, eur);
      if (ageing) await eurState(tx, 'commitment-ageing', ageing.version, eur);
    }
    const group: ClickedGroup = { company_code, basis, currency, category, open: open!, ageing, ...(eur ? { eur } : {}) };
    return { companies, open: open!, ageing, group, eur, failed: await failedCondition(tx, group) };
  });
  const { failed, ...seen } = read;

  // Step 5, the proof of P6 to P8: started by the first request that needs it, awaited for a short while.
  let proof: Proof | null = null;
  if (!failed && seen.ageing) {
    proof = await proofFor(db, { ...seen.group, ageing: seen.ageing });
    if (proof.outcome() === 'RUNNING') {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([proof.done, new Promise((resolve) => { timer = setTimeout(resolve, proofWait()); })]);
      clearTimeout(timer);
    }
  }
  return { ...seen, proof };
}

// Steps 9 and 10, after the last read of data: the companies and the role are still held, both versions are still live,
// and one audit row is written. It has names only: no amount, number or search text.
async function recorded(tx: any, req: any, pin: Pinned, action: string, filters: string[]) {
  const { companies, open, ageing, group } = pin;
  await checkStillAllowed(tx, req.user, companies, 'Your access changed while this was being read');
  const now = [await live(tx, 'open-commitment'), await live(tx, 'commitment-ageing')];
  if (now[0]?.version !== open.version || now[1]?.version !== ageing?.version) changed();
  if (pin.eur) checkRateType(pin.eur, await rateType(tx));
  await recordQuery(tx, req.user.id, `OpenCommitmentDetailService.${action}`, JSON.stringify({ companies,
    company_code: group.company_code, version: open.version, detail_version: ageing?.version ?? null, filters,
    ...(pin.eur ? { currency_view: 'EUR', rate_type: pin.eur } : {}) }));
  return { version: open.version, detail_version: ageing?.version ?? null, published_at: open.published_at };
}

// Step 2 of `explore`.
function exploreInput(data: any): Selection {
  const without = data.expected_detail_version === undefined || data.expected_detail_version === null;
  checkGroup(data, without);
  const selection = selectionOf(data);
  // Only the first page may be asked before the detail version is known.
  if (selection.marker && without) badRequest();
  return selection;
}

async function explore(req: any): Promise<Record<string, unknown>> {
  const { SELECT } = (cds as any).ql;
  let selection!: Selection;
  const pin = await pinned(req, (data) => { selection = exploreInput(data); });
  const { companies, open, ageing, group, proof } = pin;
  const { company_code, basis, currency, category } = group;

  const { eur } = pin;
  return (cds as any).db.tx(async (tx: any) => {
    const text = await textOf(tx, open.load_id);
    const parent = eur ? await eurParent(tx, open.load_id, company_code, category, eur) : (await tx.run(SELECT.from(GROUPS)
      .where({ version: open.version, basis, company_code, currency, category })))[0];
    let population: any = null;
    let filtered: any = null;
    let page: Record<string, unknown>[] | null = null;
    let next_marker: string | null = null;
    if (proof?.outcome() === 'PASSED') {
      const [currencyColumn, basisColumn] = columnsOf(basis);
      const amountColumn = eur ? COLUMN[eur] : basisColumn;
      // The group's lines, and those of them that the request asks for.
      const lines = () => (eur ? SELECT.from(EUR_LINES).where({ load_id: ageing!.load_id, company_code, category })
        : SELECT.from(LINES).where({ version: ageing!.version, company_code, [currencyColumn]: currency, category,
          [amountColumn]: { '!=': 0 } }));
      const [load] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: ageing!.load_id }));
      const asked = () => matching(lines(), selection,
        { rawKey: { load_id: load.load_id, source: load.source, MANDT: load.client }, company_code, amountColumn });
      const sumOf = async (query: any) => (eur ? eurSum(tx, query, eur)
        : (await tx.run(query.columns({ func: 'count', args: [{ val: 1 }], as: 'lines' },
          { func: 'sum', args: [{ ref: [amountColumn] }], as: 'total' })))[0]);
      population = await sumOf(lines());
      // Step 7: the marker, before any filter or sort is used.
      // In EUR a marker belongs to one rate type: it is written where the currency stands.
      const view: View = { versions: [open.version, ageing!.version], companies, company_code,
        basis: eur ? 'EUR' : basis, currency: eur ?? currency, category };
      const after = rowAfter(view, selection, amountColumn);
      filtered = selection.used.length ? await sumOf(asked()) : population;
      // One row more than the page, to know whether another page follows.
      const stored: any[] = await tx.run(inOrder(asked(), selection, amountColumn, after, !!eur).limit(selection.top + 1));
      const shown = stored.slice(0, selection.top);
      const worked = shown.length ? await workedFor(tx, req.user, pin, shown) : null;
      const rateOf = eur && worked ? await eurRates(tx, ageing!.load_id, eur, shown) : null;
      page = shown.length ? worked && shown.map((row) => ({
        ...worked.about(row),
        ...(rateOf ? eurAmountsOf(row, worked.lineOf(row), rateOf(row), text) : amountsOf(row, worked.lineOf(row), basis, text)),
      })) : [];
      if (stored.length > shown.length) next_marker = markerAfter(view, selection, amountColumn, shown[shown.length - 1]);
      // A row that does not agree with its published line ends what the proof said (contract section 2.1).
      if (!page) proof.contradict();
    }

    const head = await recorded(tx, req, pin, 'explore', selection.used);
    // Still proven now, with nothing left to wait for: a result that expired or was contradicted proves nothing.
    const ties = !!page && proof!.outcome() === 'PASSED';
    const total = (sum: any) => (eur ? sum.total : text(sum.total, currency));
    const [keyed] = eur && ageing ? await tx.run(SELECT.from('jod.mart.CommitmentAgeingCoverage').columns('business_date')
      .where({ version: ageing.version, company_code })) : [];
    return {
      state: !ties ? 'WAITING' : Number(population.lines) ? 'READY' : 'NO_ROWS', ...head,
      ...(eur ? { rate_type: eur, key_date: keyed?.business_date ?? null, lines_without_rate: ties ? population.without : null,
        filtered_without_rate: ties ? filtered.without : null } : {}),
      parent_total: !parent ? null : eur ? eurText(parent.open_commitment) : text(parent.open_commitment, currency),
      population_total: ties ? total(population) : null, population_rows: ties ? Number(population.lines) : null,
      filtered_total: ties ? total(filtered) : null, filtered_rows: ties ? Number(filtered.lines) : null, ties,
      rows: ties ? page : [], next_marker: ties ? next_marker : null,
    };
  });
}

// Step 2 of `document` and `history`: the line by its order and item, and both versions.
function lineInput(data: any): void {
  checkGroup(data, false);
  if (typeof data.document_key !== 'string' || !/^.{1,10}$/.test(data.document_key)
    || typeof data.line_key !== 'string' || !/^.{1,5}$/.test(data.line_key)) badRequest();
}

// Step 6: the line is part of the clicked figure. Nothing in RAW is read for the order and item asked before this holds,
// and every way of not holding gives the same answer.
async function lineOfFigure(db: any, pin: Pinned, document_key: string, line_key: string): Promise<any> {
  const { SELECT } = (cds as any).ql;
  const { company_code, basis, currency, category } = pin.group;
  const [currencyColumn, amountColumn] = columnsOf(basis);
  const [line] = await db.run(pin.eur
    ? SELECT.from(EUR_LINES).where({ load_id: pin.ageing!.load_id, company_code, category, document_key, line_key })
    : SELECT.from(LINES).where({ version: pin.ageing!.version, company_code,
      [currencyColumn]: currency, category, document_key, line_key, [amountColumn]: { '!=': 0 } }));
  return line ?? refuse(404, 'This item is not available');
}

// A SAP date as it is stored (`YYYYMMDD`), or `null` when none is held.
const sapDate = (value: unknown): string | null => {
  const read = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value ?? ''));
  return read && value !== '00000000' ? `${read[1]}-${read[2]}-${read[3]}` : null;
};

// The schedule lines or account assignments of one order line: at most 100 in key order, with the count of all.
async function listOf(db: any, entity: string, key: string, where: object) {
  const { SELECT } = (cds as any).ql;
  const [counted] = await db.run(SELECT.from(entity).columns({ func: 'count', args: [{ val: 1 }], as: 'all' }).where(where));
  const rows: any[] = await db.run(SELECT.from(entity).where(where).orderBy(key).limit(LIST));
  return { rows, count: Number(counted.all) };
}

async function detail(req: any): Promise<Record<string, unknown>> {
  const { document_key, line_key } = req.data;
  const pin = await pinned(req, lineInput);
  const { open, proof } = pin;

  return (cds as any).db.tx(async (tx: any) => {
    let found: Record<string, unknown> | null = null;
    if (proof?.outcome() === 'PASSED') {
      const stored = await lineOfFigure(tx, pin, document_key, line_key);
      const worked = await workedFor(tx, req.user, pin, [stored]);
      if (!worked) proof.contradict();
      else {
        const text = await textOf(tx, open.load_id);
        const of = { ...worked.rawKey, EBELN: stored.document_key, EBELP: stored.line_key };
        const schedule = await listOf(tx, 'jod.raw.EKET', 'ETENR', of);
        const accounts = await listOf(tx, 'jod.raw.EKKN', 'ZEKKN', of);
        const amounts = ['DOCUMENT', 'LOCAL'].map((basis) => ({ basis, ...amountsOf(stored, worked.lineOf(stored), basis, text) }));
        let inEur: Record<string, unknown> = {};
        if (pin.eur) {
          const rateOf = await eurRates(tx, pin.ageing!.load_id, pin.eur, [stored]);
          const { currency, open: inEuro, ordered, received, invoiced, row_check, ...about } =
            eurAmountsOf(stored, worked.lineOf(stored), rateOf(stored), text);
          inEur = { rate_type: pin.eur, ...about,
            amounts: [{ basis: 'EUR', currency, open: inEuro, ordered, received, invoiced, row_check }, ...amounts] };
        }
        found = {
          ...worked.about(stored), amounts, ...inEur,
          delivery_dates: schedule.rows.map((row) => ({ schedule_line: row.ETENR, delivery_date: sapDate(row.EINDT) })),
          delivery_date_count: schedule.count,
          // A field that the load did not copy stays null; an empty one means SAP holds none.
          assignments: accounts.rows.map((row) => ({ sequence: row.ZEKKN, cost_centre: row.KOSTL, gl_account: row.SAKTO,
            wbs: row.PS_PSP_PNR, internal_order: row.AUFNR, network: row.NPLNR, asset: row.ANLN1,
            asset_subnumber: row.ANLN2, project: row.PROJN, profit_centre: row.PRCTR })),
          assignment_count: accounts.count,
        };
      }
    }

    const head = await recorded(tx, req, pin, 'document', []);
    const ready = !!found && proof!.outcome() === 'PASSED';
    return { state: ready ? 'READY' : 'WAITING', ...head, ...(ready ? found : {}) };
  });
}

// The value of one record as SAP posted it: the stored amount shifted to the currency's places, with the record's debit
// or credit sign applied once. `null` when the amount, its currency or the sign is not usable: never a zero.
function postedValue(stored: unknown, currency: unknown, indicator: unknown, places: Record<string, unknown>,
  complete: boolean): string | null {
  if (!/^[A-Z]{3}$/.test(String(currency ?? '')) || !['S', 'H'].includes(String(indicator))) return null;
  const context = { table_name: 'EKBE', field_name: 'WRBTR' };
  try {
    const scale = rawCurrencyPlaces(String(currency), places, complete, context);
    const amount = shiftDecimal(parseRawAmount(stored, context), 2 - scale);
    const signed = indicator === 'H' ? { coefficient: -amount.coefficient, scale: amount.scale } : amount;
    return toFixedDecimal(signed, scale);
  } catch {
    return null;
  }
}

// Step 2 of `history`.
function historyInput(data: any): HistorySelection {
  lineInput(data);
  return historySelectionOf(data);
}

async function history(req: any): Promise<Record<string, unknown>> {
  const { SELECT } = (cds as any).ql;
  let selection!: HistorySelection;
  const pin = await pinned(req, (data) => { selection = historyInput(data); });
  const { companies, open, ageing, group, proof } = pin;
  const { company_code, basis, currency, category } = group;

  return (cds as any).db.tx(async (tx: any) => {
    let found: Record<string, unknown> | null = null;
    if (proof?.outcome() === 'PASSED') {
      const stored = await lineOfFigure(tx, pin, selection.document_key, selection.line_key);
      const [load] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: ageing!.load_id }));
      const rawKey = { load_id: load.load_id, source: load.source, MANDT: load.client };
      const [order] = await tx.run(SELECT.from('jod.raw.EKKO').columns('EBELN')
        .where({ ...rawKey, BUKRS: company_code, EBELN: stored.document_key }));
      if (!order) proof.contradict();
      else {
        const of = { ...rawKey, EBELN: stored.document_key, EBELP: stored.line_key };
        // The same two types that the ledger counts.
        const records = (types: string[]) => SELECT.from('jod.raw.EKBE').where({ ...of, VGABE: { in: types } });
        const chosen = selection.type ? [selection.type] : ['1', '2'];
        const count = async (types: string[]) => Number((await tx.run(records(types)
          .columns({ func: 'count', args: [{ val: 1 }], as: 'all' })))[0].all);
        const total = await count(['1', '2']);
        const view: View = { versions: [open.version, ageing!.version], companies, company_code, basis, currency, category };
        // One record more than the page, to know whether another page follows.
        const read: any[] = await tx.run(historyInOrder(records(chosen), view, selection).limit(selection.top + 1));
        const shown = read.slice(0, selection.top);
        const years: any[] = await tx.run(records(['1', '2']).columns('GJAHR').groupBy('GJAHR'));
        const tcurx: any[] = await tx.run(SELECT.from('jod.raw.TCURX').where({ load_id: load.load_id, source: load.source }));
        const places = Object.fromEntries(tcurx.map((row) => [row.CURRKEY, row.CURRDEC]));
        const complete = await tcurxCompleteForLoad(tx, load.load_id);
        const loadYear = await loadYearFor(tx, load.load_id);
        const rate = pin.eur ? (await eurRates(tx, ageing!.load_id, pin.eur, [stored]))(stored) : null;
        // The value in EUR is that of the record's amount the line's EUR figure is taken from.
        const inEur = (local: string | null, currency_local: string, document: string | null, currency_document: string) => {
          const source = eurSource({ local, currency_local, document, currency_document } as LineAmounts);
          return rate!.convert(source.amount, source.currency);
        };
        found = {
          total_rows: total,
          filtered_rows: selection.type ? await count(chosen) : total,
          fiscal_years: [...new Set([...(loadYear ? [loadYear] : []), ...years.map((row) => row.GJAHR)])].sort(),
          ...(pin.eur ? { rate_type: pin.eur } : {}),
          rows: shown.map((row) => {
            const value_document = postedValue(row.WRBTR, row.WAERS, row.SHKZG, places, complete);
            const value_local = postedValue(row.DMBTR, row.HSWAE, row.SHKZG, places, complete);
            return {
              type: row.VGABE, posting_date: sapDate(row.BUDAT), fiscal_year: row.GJAHR, document_number: row.BELNR,
              currency_document: row.WAERS, value_document, currency_local: row.HSWAE, value_local,
              ...(rate ? { value_eur: inEur(value_local, row.HSWAE, value_document, row.WAERS) } : {}),
            };
          }),
          next_marker: read.length > shown.length ? historyMarkerAfter(view, selection, shown[shown.length - 1]) : null,
        };
      }
    }

    const head = await recorded(tx, req, pin, 'history', selection.type ? ['type'] : []);
    const ready = !!found && proof!.outcome() === 'PASSED';
    const state = !ready ? 'WAITING' : (found!.total_rows ? 'READY' : 'NO_ROWS');
    return { state, ...head, ...(ready ? found : {}) };
  });
}

export default class OpenCommitmentDetailService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    const answer = (action: (req: any) => Promise<unknown>) => (req: any) => {
      // Before anything can refuse: neither an answer nor a refusal is kept by the browser.
      noStore();
      return action(req);
    };
    (this as any).on('explore', answer(explore));
    (this as any).on('document', answer(detail));
    (this as any).on('history', answer(history));
    return super.init();
  }
}
