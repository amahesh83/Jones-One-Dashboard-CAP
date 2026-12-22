import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

type Row = Record<string, string | undefined>;
type Amounts = { certified: Decimal; awaiting_release: Decimal; payable: Decimal; retention_held: Decimal; paid: Decimal };
type Chain = { BUKRS: string; DPCNR: string; KOART: string; DPCTP: string; EBELN: string; EBELP: string; LIFNR: string; WAERS: string };
type Window = { from: string; through: string };

/** A segment's measure, or undefined when the DPCPT/indicator rule counts nothing (listed as segment_rule_excluded). */
export type DpcSegmentMeasure = keyof Amounts | undefined;

/**
 * A row code the chain rules do not know (SHKZG outside S/H, a blank included): typed here because
 * this module stays free of the RunProblem catalogue, and turned into the named `unknown_code`
 * STOP by the CORE build (srv/core-dpc.ts). The row is carried so the record can name it.
 */
export class DpcUnknownCodeError extends Error {
  readonly field: string;
  readonly value: string;
  readonly row: Row;
  constructor(field: string, value: string, row: Row) {
    super(`Down-payment row has an unknown ${field}: ${value || '(blank)'}`);
    this.name = 'DpcUnknownCodeError';
    this.field = field;
    this.value = value;
    this.row = row;
  }
}
/** How a down-payment document's status is treated: counted (1, 3, 4), parked (2, never counted), or no rule. */
export type DpcCountingStatus = 'counted' | 'parked' | 'no_rule';

/** The chain scope rule (vendor, subcontract chains of 8-series POs or no PO), shared with the CORE preflight. */
export function chainInScope(chain: { KOART?: string; DPCTP?: string; EBELN?: string }): boolean {
  if (chain.KOART !== 'K' || chain.DPCTP !== 'SUBC') return false;
  const order = String(chain.EBELN ?? '').trim();
  return !order.replace(/[0 ]/g, '') || order.startsWith('8');
}

/** Status 2 is parked and skipped before any date or amount is parsed; only 1, 3 and 4 count. */
export function countingStatus(status: unknown): DpcCountingStatus {
  const text = String(status ?? '').trim();
  if (text === '2') return 'parked';
  return ['1', '3', '4'].includes(text) ? 'counted' : 'no_rule';
}

/** The measure a segment contributes to under the DPC rules, or undefined when no measure counts it. */
export function segmentMeasure(row: Row, doc: Row): DpcSegmentMeasure {
  const code = String(row.DPCPT ?? '').trim();
  const indicator = row.SP_GL_IND?.trim() ?? '';
  if (code === '1') return 'certified';
  if (code === 'G' && indicator === 'K') return 'awaiting_release';
  if (code === 'B') return 'payable';
  if (code === 'F' && indicator === 'J') return 'retention_held';
  if (code === 'D' && doc.DPCDT === 'PA' && !(doc.OBJ_KEY ?? '').startsWith('0100')) return 'paid';
  return undefined;
}

/** A SAP DATS day, or null when blank/all-zero (a DATS field's all-zero value is blank, §11.1 #3). */
export function postingDay(value: unknown): string | null {
  const text = String(value ?? '').trim();
  if (!text || /^0+$/.test(text)) return null;
  return isoDay(text);
}

const ZERO = parseDecimal('0');
// This report is FY2025 DPC activity (1 January to 31 December 2025), not a balance at 31 December 2025.
// A closing balance would need a verified SAP opening balance and is a separate, unproven report.
const CARD_TEXT = `**Title:** Subcontract certificates — FY2025 activity

**What it shows:** FY2025 activity: 1 January to 31 December 2025. For each subcontract (purchase orders starting with 8): how much work Jones certified during 2025, how much was waiting to be released for payment, how much was released and paid, and how much security retention Jones was still holding. This is activity during 2025, not a balance at 31 December 2025; a balance at 31 December would need a verified opening balance. Amounts exclude VAT and are shown in the document currency, per company.

**The five numbers:**
- **Certified:** work Jones agreed in the selected period.
- **Awaiting release:** certified but not yet released for payment (special G/L K still open).
- **Released:** approved for payment, including the part kept as retention.
- **Paid:** cash paid against released amounts.
- **Retention held:** security retention kept back (special G/L J) and not yet released.

**Included:** SAP Down Payment Chains for vendors (chain type SUBC), linked to an 8-series PO. Certificates, releases, payments and retention, with reversals counted as minus on their own date. Chains with no PO are included and flagged.

**Not included:** Customer chains (what customers owe Jones), SAP advance payments and down-payment requests (Jones subcontracts don't use them), VAT, and invoices posted outside the chain (for example MIRO invoices on the same PO, which are in the Invoiced card). Certified is not the same as Paid; use the Paid card for all supplier payments.

**Example:** A subcontractor's work for March is certified at €100,000. The card shows Certified €100,000 and Awaiting release €100,000. A week later Jones releases it: Awaiting release drops to €0, Released becomes €100,000, of which €95,000 is payable and €5,000 is held as retention. After the payment run, Paid shows €95,000 and Retention held €5,000. If the certificate had been reversed instead, everything nets back to €0. *(Made-up figures.)*

**How the numbers fit:** Certified = Awaiting release + Released. Released = Payable (paid + still to pay) + Retention held. When retention is let go at the end of the job, Released stays the same: Retention held falls and Payable rises.

**Technical details:** Source: SAP DPC add-on tables \`/SAPPCE/TDPC01\` (chain, PO), \`TDPC20\` (documents), \`TDPC21\` (segments), \`TDPC22\` (local currency). Scope: \`KOART = K\`, \`DPCTP = SUBC\`, \`EBELN\` like 8*. Documents with \`DOC_STAT\` 1, 3 and 4 count with their sign on their posting date; status 2 never counts. Amounts are \`AMT_DOCCUR_NET\` (excluding VAT).
- Certified = \`DPCPT 1\` credit.
- Awaiting release = \`DPCPT G\` (indicator K) credit − debit.
- Released = \`DPCPT B\` (key 31) credit − debit + \`DPCPT F\` (indicator J) credit − debit.
- Paid = \`DPCPT D\` on payment documents (\`DPCDT PA\`).
- Retention held = \`DPCPT F\` (indicator J) credit − debit.
- Still to pay = \`DPCPT B\` net − Paid.

Reconciles to vendor line items: FI postings with posting keys 39 and 29, signed (H positive, S negative), kept separate by indicator (K = Awaiting release; J = Retention held) at the same company and currency. Posting key 29 is the other half of the same posting, not a documented reversal; both halves together equal the signed FI total. A mismatch is reported with the reason "retention released outside the DPC chain", never clamped; FI document type \`YA\`, reference \`AWTYP DIDPC\`.

**Status:** UNVERIFIED. Built from SAP data patterns. Business has not yet confirmed the meaning of K ("waiting for release") and J (security retention).`;

export const DPC_CARD_TEXT = CARD_TEXT;
export type DpcWindow = { period: Window; running_total: Window };
export type DpcChainAmount = {
  basis: 'DOCUMENT'; company: string; currency: string; chain: string; purchase_order: string; purchase_order_item: string;
  vendor: string; flags: string[]; certified_period: string; certified_running_total: string;
  awaiting_release: string; released: string; payable: string; retention_held: string;
  paid: string; still_to_pay: string; contributing_row_keys: string[];
};
export type DpcGroup = { basis: 'DOCUMENT'; company: string; currency: string; certified_period: string; certified_running_total: string;
  awaiting_release: string; released: string; payable: string; retention_held: string; paid: string; still_to_pay: string; contributing_row_keys: string[];
  reconciliation: { verdict: 'reconciled' | 'mismatch' | 'not_available'; awaiting_release: DpcControlCheck; retention_held: DpcControlCheck };
  gross_reconciliation: { verdict: 'reconciled' | 'mismatch' | 'not_available'; awaiting_release: DpcControlCheck; retention_held: DpcControlCheck } };
export type DpcControlCheck = { ledger: string; control: string | null; difference: string | null; verdict: 'reconciled' | 'mismatch' | 'not_available' };

function required(row: Row, field: string): string {
  const value = row[field]?.trim() ?? '';
  if (!value) throw new Error(`Down-payment row missing ${field}`);
  return value;
}
function isoDay(value: string): string {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid posting date ${value}`);
  // A present date in year 0000 is malformed, never a real day: only the all-zero DATS value is blank (§11.1 #3).
  // JavaScript's Date would accept 0000-01-01 and the segment would silently leave every window.
  if (match[1] === '0000') throw new Error(`Invalid posting date ${value}`);
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${day}T00:00:00Z`);
  // An invalid date has no ISO text: check it first, so 00000000 is a plain Error, never a RangeError.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) throw new Error(`Invalid posting date ${value}`);
  return day;
}
function add(target: Amounts, key: keyof Amounts, value: Decimal): void { target[key] = addDecimal(target[key], value); }
function fmt(value: Decimal): string { return toFixedDecimal(value, value.scale); }
function signedField(row: Row, field: 'AMT_DOCCUR_NET' | 'AMT_DOCCUR_GROSS'): Decimal {
  const amount = parseDecimal(required(row, field));
  const key = row.SHKZG?.trim() ?? '';
  if (key === 'H') return amount;
  if (key === 'S') return subtractDecimal(ZERO, amount);
  // Blank included: a broken extract is an unknown code, never a silent zero (§9 DQ-13).
  throw new DpcUnknownCodeError('SHKZG', key, row);
}
function signed(row: Row): Decimal { return signedField(row, 'AMT_DOCCUR_NET'); }
function windowContains(date: string, window: Window): boolean {
  const from = isoDay(window.from); const through = isoDay(window.through);
  if (from > through) throw new Error('Down-payment window start is after its end');
  return date >= from && date <= through;
}
function zeroes(): Amounts { return { certified: ZERO, awaiting_release: ZERO, payable: ZERO, retention_held: ZERO, paid: ZERO }; }
function rowKey(row: Row): string { return [row.BUKRS, row.DPCNR, row.DCPNR, row.DPNRB, row.DPNRS].map((part) => part ?? '').join('/'); }
function documentKey(row: Row): string { return [row.BUKRS, row.DPCNR, row.DCPNR, row.DPNRB].join('/'); }
function indexDocuments(documents: Row[]): Map<string, Row> {
  const index = new Map<string, Row>();
  for (const document of documents) {
    const key = documentKey(document);
    if (!index.has(key)) index.set(key, document);
  }
  return index;
}

type GrossAmounts = { awaiting_release: Decimal; retention_held: Decimal };
type Counted = { row_key: string; company: string; currency: string; measure: keyof Amounts; amount: string;
  gross_amount?: string; day: string };
type Run = {
  amounts: Map<string, Amounts>; gross: Map<string, GrossAmounts>; keys: Map<string, Set<string>>; flags: Map<string, Set<string>>; breaks: Set<string>;
  counted: Map<string, Counted[]>; skipped: { company: string; row_key: string; reason: string; code?: string }[];
};
function zeroGross(): GrossAmounts { return { awaiting_release: ZERO, retention_held: ZERO }; }
function deriveRun(chains: Chain[], documents: Row[], segments: Row[], window: Window): Run {
  const chainIndex = new Map<string, Chain>();
  for (const chain of chains) {
    if (!chainInScope(chain)) continue;
    chainIndex.set(`${chain.BUKRS}/${chain.DPCNR}`, chain);
  }
  const docIndex = indexDocuments(documents);
  const buckets = new Map<string, Amounts>(); const grossBuckets = new Map<string, GrossAmounts>();
  const keys = new Map<string, Set<string>>(); const flags = new Map<string, Set<string>>();
  const counted = new Map<string, Counted[]>();
  const skipped: Run['skipped'] = [];
  for (const row of segments) {
    const key = rowKey(row); const company = required(row, 'BUKRS'); const chain = chainIndex.get(`${company}/${required(row, 'DPCNR')}`);
    const doc = docIndex.get(documentKey(row));
    if (!doc || !chain) { skipped.push({ company, row_key: key, reason: !doc ? 'missing document' : 'chain outside scope' }); continue; }
    const status = countingStatus(doc.DOC_STAT);
    if (status === 'parked') { skipped.push({ company, row_key: key, reason: 'status 2 excluded' }); continue; }
    if (status === 'no_rule') { skipped.push({ company, row_key: key, reason: 'no counting rule for status' }); continue; }
    const date = postingDay(doc.PSTNG_DATE);
    if (!date) { skipped.push({ company, row_key: key, reason: 'blank mandatory date' }); continue; }
    if (!windowContains(date, window)) continue;
    const measure = segmentMeasure(row, doc);
    if (!measure) { skipped.push({ company, row_key: key, reason: 'segment excluded by DPC rule' }); continue; }
    // A blank currency is listed by the CORE preflight: it never reaches valuation (no places, no group).
    const currency = String(row.CURRENCY ?? '').trim();
    if (!currency) { skipped.push({ company, row_key: key, reason: 'blank document currency' }); continue; }
    const bucketKey = `${company}/${currency}/${chain.DPCNR}`;
    if (!buckets.has(bucketKey)) { buckets.set(bucketKey, zeroes()); keys.set(bucketKey, new Set()); flags.set(bucketKey, new Set()); }
    const bucket = buckets.get(bucketKey)!;
    const amount = signed(row); const delta = measure === 'paid' ? subtractDecimal(ZERO, amount) : amount;
    add(bucket, measure, delta); keys.get(bucketKey)!.add(key);
    let grossDelta: Decimal | undefined;
    if (measure === 'awaiting_release' || measure === 'retention_held') {
      grossDelta = signedField(row, 'AMT_DOCCUR_GROSS');
      if (!grossBuckets.has(bucketKey)) grossBuckets.set(bucketKey, zeroGross());
      const grossBucket = grossBuckets.get(bucketKey)!;
      grossBucket[measure] = addDecimal(grossBucket[measure], grossDelta);
    }
    const events = counted.get(bucketKey) ?? [];
    events.push({ row_key: key, company, currency, measure, amount: fmt(delta),
      ...(grossDelta === undefined ? {} : { gross_amount: fmt(grossDelta) }), day: date });
    counted.set(bucketKey, events);
    if (measure === 'certified' && compareDecimal(delta, ZERO) < 0) flags.get(bucketKey)!.add('certificate debit line (a reversal); netted, never dropped');
    if (currency !== chain.WAERS) flags.get(bucketKey)!.add('segment currency differs from the chain currency; kept in its own currency');
  }
  const breaks = new Set<string>();
  for (const [key, value] of buckets) {
    const released = addDecimal(value.payable, value.retention_held);
    if (compareDecimal(value.certified, addDecimal(value.awaiting_release, released)) !== 0) {
      breaks.add(key);
      skipped.push({ company: key.split('/')[0], row_key: key.split('/').slice(0, 3).join('/'),
        reason: `DPC: ${key} certified ${fmt(value.certified)} is not awaiting release ${fmt(value.awaiting_release)} plus released ${fmt(released)}`, code: 'identity-1' });
    }
  }
  return { amounts: buckets, gross: grossBuckets, keys, flags, breaks, counted, skipped };
}

function measures(amounts: Amounts, running?: Decimal): Record<string, string> {
  const released = addDecimal(amounts.payable, amounts.retention_held);
  return { certified: fmt(amounts.certified), certified_running_total: fmt(running ?? ZERO), awaiting_release: fmt(amounts.awaiting_release),
    released: fmt(released), payable: fmt(amounts.payable), retention_held: fmt(amounts.retention_held), paid: fmt(amounts.paid),
    still_to_pay: fmt(subtractDecimal(amounts.payable, amounts.paid)) };
}

/** A counted segment of a zeroed chain, for the identity_break exception report (plain data: this module stays free of cds). */
export type DpcIdentityRow = Counted & { period_run: boolean };
/** What zeroing a broken chain took out of the FI 39 K/J expectation, so the reconciliation compares like with like. */
export type DpcFiAdjustment = { company: string; currency: string; account: 'awaiting_release' | 'retention_held'; amount: string };
/**
 * The FI control line after the listed segments of zeroed chains are taken out of it, with the verdict judged
 * on it. The group's `reconciliation` keeps the raw FI figures (the published report shows control and
 * adjustment separately); this is the adjusted view the verdict comes from.
 */
export type DpcAdjustedControl = {
  company: string; currency: string; account: 'awaiting_release' | 'retention_held';
  ledger: string; control: string | null; adjustment: string; adjusted_control: string | null;
  adjusted_difference: string | null; verdict: 'reconciled' | 'mismatch' | 'not_available';
};

export function calculateDownPaymentChains(chains: Chain[], documents: Row[], segments: Row[], windows: DpcWindow, fiControls: Row[] = []) {
  if (!chains.length || !documents.length || !segments.length) throw new Error('Down-payment inputs are unavailable, not zero');
  const period = deriveRun(chains, documents, segments, windows.period);
  const cumulative = deriveRun(chains, documents, segments, windows.running_total);
  const identity = new Set([...period.breaks, ...cumulative.breaks]);
  // Identity Option A: the chain stays zeroed (the identity is kept), and every counted segment of it is reported
  // once as identity_break. The FI K/J expectation drops those segments' amounts, since the zeroed ledger no longer holds them.
  const identityRows: DpcIdentityRow[] = [];
  const listed = new Set<string>();
  const noteIdentity = (run: Run, broken: Set<string>, periodRun: boolean) => {
    for (const bucketKey of [...broken].sort()) for (const event of run.counted.get(bucketKey) ?? []) {
      if (listed.has(event.row_key)) continue;
      listed.add(event.row_key);
      identityRows.push({ ...event, period_run: periodRun });
    }
  };
  noteIdentity(period, period.breaks, true);
  noteIdentity(cumulative, cumulative.breaks, false);
  const fiAdjustments: DpcFiAdjustment[] = identityRows
    .filter((row) => row.period_run && (row.measure === 'awaiting_release' || row.measure === 'retention_held'))
    .map((row) => ({ company: row.company, currency: row.currency, account: row.measure as 'awaiting_release' | 'retention_held', amount: row.amount }));
  const grossFiAdjustments: DpcFiAdjustment[] = identityRows
    .filter((row) => row.period_run && (row.measure === 'awaiting_release' || row.measure === 'retention_held'))
    .map((row) => {
      if (row.gross_amount === undefined) throw new Error(`Down-payment row missing AMT_DOCCUR_GROSS: ${row.row_key}`);
      return { company: row.company, currency: row.currency, account: row.measure as 'awaiting_release' | 'retention_held',
        amount: row.gross_amount };
    });
  const docIndex = indexDocuments(documents);
  const selectedGroups = new Set<string>();
  for (const row of segments) {
    const chain = chainIndexFor(chains, row); const doc = docIndex.get(documentKey(row));
    if (!chain || !doc || countingStatus(doc.DOC_STAT) === 'parked') continue;
    const day = postingDay(doc.PSTNG_DATE);
    if (!day) continue;
    const currency = String(row.CURRENCY ?? '').trim();
    if (!currency) continue;
    if (windowContains(day, windows.period)) {
      selectedGroups.add(`${row.BUKRS}/${currency}`);
    }
  }
  const rows = new Map<string, { chain: Chain; currency: string }>();
  for (const row of segments) {
    const chain = chainIndexFor(chains, row);
    const doc = docIndex.get(documentKey(row));
    if (!chain || !doc) continue;
    if (countingStatus(doc.DOC_STAT) === 'parked') continue;
    const date = postingDay(doc.PSTNG_DATE);
    if (!date) continue;
    if (!windowContains(date, windows.period) && !windowContains(date, windows.running_total)) continue;
    const currency = String(row.CURRENCY ?? '').trim();
    if (!currency) continue;
    if (!selectedGroups.has(`${row.BUKRS}/${currency}`)) continue;
    rows.set(`${row.BUKRS}/${currency}/${chain.DPCNR}`, { chain, currency });
  }
  const chainResults: DpcChainAmount[] = [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => {
    const p = period.amounts.get(key); const c = cumulative.amounts.get(key); const broken = identity.has(key);
    const order = item.chain.EBELN.trim();
    const flags = [...new Set([...(broken ? ['identity_break'] : []), ...(!order.replace(/[0 ]/g, '') ? ['no_purchase_order'] : []), ...(period.flags.get(key) ?? []), ...(cumulative.flags.get(key) ?? [])])];
    const values = measures(p ?? zeroes(), c?.certified);
    const chainKey = `${item.chain.BUKRS}/${item.currency}/${item.chain.DPCNR}`;
    const rowKeys = [...new Set([
      ...(period.breaks.has(key) ? [] : period.keys.get(chainKey) ?? []),
      ...(cumulative.breaks.has(key) ? [] : cumulative.keys.get(chainKey) ?? []),
    ])].sort();
    return { basis: 'DOCUMENT' as const, company: item.chain.BUKRS, currency: item.currency, chain: item.chain.DPCNR, purchase_order: order,
      purchase_order_item: item.chain.EBELP, vendor: item.chain.LIFNR, flags,
      certified_period: period.breaks.has(key) ? fmt(ZERO) : values.certified, certified_running_total: cumulative.breaks.has(key) ? fmt(ZERO) : values.certified_running_total,
      awaiting_release: period.breaks.has(key) ? fmt(ZERO) : values.awaiting_release, released: period.breaks.has(key) ? fmt(ZERO) : values.released,
      payable: period.breaks.has(key) ? fmt(ZERO) : values.payable, retention_held: period.breaks.has(key) ? fmt(ZERO) : values.retention_held,
      paid: period.breaks.has(key) ? fmt(ZERO) : values.paid, still_to_pay: period.breaks.has(key) ? fmt(ZERO) : values.still_to_pay,
      contributing_row_keys: rowKeys };
  }).sort((a, b) => a.company.localeCompare(b.company) || a.chain.localeCompare(b.chain) || a.currency.localeCompare(b.currency));
  const groupKeys = [...selectedGroups].sort();
  const controls = controlTotals(fiControls);
  // The FI 39 K/J expectation still holds the segments of a zeroed chain that the ledger no longer does.
  // Take exactly those listed amounts out of the control side before judging a verdict; a listed segment
  // with no known amount is not adjustable, so its mismatch stays visible instead of passing.
  const adjustmentFor = (company: string, currency: string, account: 'awaiting_release' | 'retention_held'): Decimal =>
    fiAdjustments.filter((row) => row.company === company && row.currency === currency && row.account === account)
      .reduce((sum, row) => addDecimal(sum, parseDecimal(row.amount)), ZERO);
  const grossAdjustmentFor = (company: string, currency: string, account: 'awaiting_release' | 'retention_held'): Decimal =>
    grossFiAdjustments.filter((row) => row.company === company && row.currency === currency && row.account === account)
      .reduce((sum, row) => addDecimal(sum, parseDecimal(row.amount)), ZERO);
  const adjustedControls: DpcAdjustedControl[] = [];
  const adjustedLine = (company: string, currency: string, account: 'awaiting_release' | 'retention_held',
    ledger: Decimal, control: Decimal | undefined): DpcAdjustedControl => {
    const adjustment = adjustmentFor(company, currency, account);
    const check = reconciliationLine(ledger, control === undefined ? undefined : subtractDecimal(control, adjustment));
    const row = { company, currency, account, ledger: check.ledger, control: control === undefined ? null : fmt(control),
      adjustment: fmt(adjustment), adjusted_control: check.control, adjusted_difference: check.difference, verdict: check.verdict };
    adjustedControls.push(row);
    return row;
  };
  const grossAdjustedControls: DpcAdjustedControl[] = [];
  const grossAdjustedLine = (company: string, currency: string, account: 'awaiting_release' | 'retention_held',
    ledger: Decimal, control: Decimal | undefined): DpcAdjustedControl => {
    const adjustment = grossAdjustmentFor(company, currency, account);
    const check = reconciliationLine(ledger, control === undefined ? undefined : subtractDecimal(control, adjustment));
    const row = { company, currency, account, ledger: check.ledger, control: control === undefined ? null : fmt(control),
      adjustment: fmt(adjustment), adjusted_control: check.control, adjusted_difference: check.difference, verdict: check.verdict };
    grossAdjustedControls.push(row);
    return row;
  };
  const grossLedgerFor = (groupRows: DpcChainAmount[], account: 'awaiting_release' | 'retention_held'): Decimal =>
    groupRows.reduce((total, row) => {
      const key = `${row.company}/${row.currency}/${row.chain}`;
      if (period.breaks.has(key)) return total;
      return addDecimal(total, period.gross.get(key)?.[account] ?? ZERO);
    }, ZERO);
  const groups: DpcGroup[] = groupKeys.map((groupKey) => {
    const [company, currency] = groupKey.split('/'); const groupRows = chainResults.filter((row) => row.company === company && row.currency === currency);
    const sum = (field: keyof DpcChainAmount) => groupRows.reduce((total, row) => addDecimal(total, parseDecimal(row[field] as string)), ZERO);
    const rowKeys = [...new Set(groupRows.flatMap((row) => row.contributing_row_keys))].sort();
    const ledgerAwaiting = sum('awaiting_release'); const ledgerRetention = sum('retention_held');
    const grossAwaiting = grossLedgerFor(groupRows, 'awaiting_release'); const grossRetention = grossLedgerFor(groupRows, 'retention_held');
    const awaitingControl = reconciliationLine(ledgerAwaiting, controls.get(`${company}/${currency}/awaiting_release`));
    const retentionControl = reconciliationLine(ledgerRetention, controls.get(`${company}/${currency}/retention_held`));
    const grossAwaitingControl = reconciliationLine(grossAwaiting, controls.get(`${company}/${currency}/awaiting_release`));
    const grossRetentionControl = reconciliationLine(grossRetention, controls.get(`${company}/${currency}/retention_held`));
    const awaitingAdjusted = adjustedLine(company, currency, 'awaiting_release', ledgerAwaiting, controls.get(`${company}/${currency}/awaiting_release`));
    const retentionAdjusted = adjustedLine(company, currency, 'retention_held', ledgerRetention, controls.get(`${company}/${currency}/retention_held`));
    const grossAwaitingAdjusted = grossAdjustedLine(company, currency, 'awaiting_release', grossAwaiting, controls.get(`${company}/${currency}/awaiting_release`));
    const grossRetentionAdjusted = grossAdjustedLine(company, currency, 'retention_held', grossRetention, controls.get(`${company}/${currency}/retention_held`));
    const verdict = [awaitingAdjusted.verdict, retentionAdjusted.verdict].includes('mismatch') ? 'mismatch'
      : [awaitingAdjusted.verdict, retentionAdjusted.verdict].includes('not_available') ? 'not_available' : 'reconciled';
    const grossVerdict = [grossAwaitingAdjusted.verdict, grossRetentionAdjusted.verdict].includes('mismatch') ? 'mismatch'
      : [grossAwaitingAdjusted.verdict, grossRetentionAdjusted.verdict].includes('not_available') ? 'not_available' : 'reconciled';
    return { basis: 'DOCUMENT' as const, company, currency, certified_period: fmt(sum('certified_period')), certified_running_total: fmt(sum('certified_running_total')),
      awaiting_release: fmt(ledgerAwaiting), released: fmt(sum('released')), payable: fmt(sum('payable')), retention_held: fmt(ledgerRetention),
      paid: fmt(sum('paid')), still_to_pay: fmt(sum('still_to_pay')), contributing_row_keys: rowKeys,
      reconciliation: { verdict, awaiting_release: awaitingControl, retention_held: retentionControl },
      gross_reconciliation: { verdict: grossVerdict, awaiting_release: grossAwaitingControl, retention_held: grossRetentionControl } };
  });
  return { groups, chains: chainResults, skipped: [...period.skipped, ...cumulative.skipped],
    identity_rows: identityRows, fi_adjustments: fiAdjustments, gross_fi_adjustments: grossFiAdjustments,
    adjusted_controls: adjustedControls, gross_adjusted_controls: grossAdjustedControls, card_text: DPC_CARD_TEXT };
}

/**
 * The FI control gaps that make a group's reconciliation unavailable or leave FI money unaccounted for:
 * `missing` names every group/account whose K (`awaiting_release`) or J (`retention_held`) control has no
 * FI row (an explicit zero is a control; absent rows are not), and `unmatched` names every nonzero control
 * total with no down-payment group for its company and currency. A zero control-only group is allowed.
 */
export function fiControlGaps(
  groups: Array<Pick<DpcGroup, 'company' | 'currency' | 'reconciliation'>>,
  fiControls: Row[],
): { missing: string[]; unmatched: string[] } {
  const accounts = ['awaiting_release', 'retention_held'] as const;
  const missing: string[] = [];
  for (const group of groups) for (const account of accounts) {
    if (group.reconciliation[account].control === null) missing.push(`${group.company}/${group.currency}/${account}`);
  }
  const groupKeys = new Set(groups.map((group) => `${group.company}/${group.currency}`));
  const unmatched: string[] = [];
  for (const [key, total] of controlTotals(fiControls)) {
    const [company, currency] = key.split('/');
    if (compareDecimal(total, ZERO) !== 0 && !groupKeys.has(`${company}/${currency}`)) unmatched.push(key);
  }
  return { missing: [...new Set(missing)].sort(), unmatched: [...new Set(unmatched)].sort() };
}

function controlTotals(rows: Row[]): Map<string, Decimal> {
  const totals = new Map<string, Decimal>();
  for (const row of rows) {
    // FI activity control: posting keys 39 and 29 are the two halves of the same posting, signed (SHKZG H positive,
    // S negative), K and J kept separate at company/currency. On SAP QAS in-scope vendor chains (IE01, FY2025
    // documents), the signed 39+29 totals equal the signed FI totals for 8 of 8 company/currency/K-or-J groups exactly,
    // while 39 alone leaves differences. 29 is the opposite half of the posting, not a documented reversal.
    if ((row.POSTING_KEY !== '39' && row.POSTING_KEY !== '29') || (row.SP_GL_IND !== 'K' && row.SP_GL_IND !== 'J')) continue;
    const account = row.SP_GL_IND === 'K' ? 'awaiting_release' : 'retention_held';
    const key = `${required(row, 'BUKRS')}/${required(row, 'CURRENCY')}/${account}`;
    totals.set(key, addDecimal(totals.get(key) ?? ZERO, signed(row)));
  }
  return totals;
}

function reconciliationLine(ledger: Decimal, control?: Decimal): DpcControlCheck {
  if (control === undefined) return { ledger: fmt(ledger), control: null, difference: null, verdict: 'not_available' };
  const difference = subtractDecimal(ledger, control);
  return { ledger: fmt(ledger), control: fmt(control), difference: fmt(difference), verdict: compareDecimal(difference, ZERO) === 0 ? 'reconciled' : 'mismatch' };
}

function chainIndexFor(chains: Chain[], row: Row): Chain | undefined {
  const chain = chains.find((item) => item.BUKRS === row.BUKRS && item.DPCNR === row.DPCNR && item.KOART === 'K' && item.DPCTP === 'SUBC');
  if (!chain) return undefined;
  const order = chain.EBELN.trim();
  return !order.replace(/[0 ]/g, '') || order.startsWith('8') ? chain : undefined;
}
