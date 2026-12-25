import cds from '@sap/cds';
import { calculateLifecycle, calculatePoLineStatuses, poLineStatusLines, type LifecycleResult, type PoLineStatusLine, type PaymentStatusOptions, type PaymentStatusRow } from './measures/lifecycle.ts';
import type { OpenCommitmentOptions, OpenCommitmentRow } from './measures/openCommitment.ts';
import { sameAmount, type InvoiceOptions, type InvoiceRow } from './invoiced.ts';
import { openLedgerInput } from './core-open-commitment.ts';
import { ledgerNotes } from './po-ledger.ts';
import { ledgerAdjustments, ledgerDataNotes, ledgerMarkers, persistLedgerProblems } from './po-reconciliation.ts';
import { tcurxCompleteForLoad } from './source-values.ts';
import { rawCurrencyPlaces } from './problem-values.ts';
import { inBlocks } from './raw-blocks.ts';
import { COLUMN, eurBuild, eurLine, loadRates } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';

const LINE_BLOCK = 5000;

const lineKey = (row: { company_code: string; document_key: string; line_key: string }): string =>
  JSON.stringify([row.company_code, row.document_key, row.line_key]);

// Group currency EUR (decision 37): each order line at its order date, by the rule of Committed. A line is converted
// once and carried on both of its status rows; the groups are those rows added up.
async function withEur(db: any, load_id: string, rows: OpenCommitmentRow[], lines: PoLineStatusLine[]) {
  const rates = await loadRates(db, load_id);
  if (!rates) return { lines, groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, 'lifecycle');
  const ledger = new Map(rows.map((row) => [lineKey(row), row]));
  const converted = new Map<string, ReturnType<typeof eurLine> & { currency_local: string; net_local: string }>();
  const groups = new Map<string, any>();
  const stored = lines.map((line) => {
    const id = lineKey(line);
    let own = converted.get(id);
    if (!own) {
      const row = ledger.get(id)!;
      const local = parseDecimal(row.net_local);
      const signed = row.return_item === 'Y' ? { ...local, coefficient: -local.coefficient } : local;
      const net_local = toFixedDecimal(signed, signed.scale);
      own = {
        currency_local: row.currency_local, net_local,
        ...eurLine(eur, line.company_code, { local: net_local, currency_local: row.currency_local,
          document: line.document_net, currency_document: line.currency }, { date: row.document_date, source: 'order' }),
      };
      converted.set(id, own);
    }
    for (const rate_type of RATE_TYPES) {
      const of = [line.company_code, line.category, line.dimension, line.status, rate_type];
      const key = JSON.stringify(of);
      const group = groups.get(key) ?? { load_id, group_kind: 'PO_LINE', company_code: line.company_code,
        category: line.category, dimension: line.dimension, status: line.status, rate_type, amount: null,
        line_count: 0, lines_without_rate: 0 };
      const value = own[COLUMN[rate_type]];
      group.line_count += 1;
      if (value === null) group.lines_without_rate += 1;
      else group.amount = toFixedDecimal(addDecimal(parseDecimal(group.amount ?? '0'), parseDecimal(value)), 6);
      groups.set(key, group);
    }
    return { ...line, ...own };
  });
  return { lines: stored, groups: [...groups.values()], used: eur.ratesUsed(), gaps: eur.gaps() };
}

async function insertEur(tx: any, eur: Awaited<ReturnType<typeof withEur>>): Promise<void> {
  const { INSERT } = (cds as any).ql;
  for (const [entity, entries] of [
    ['jod.core.LifecycleStatusGroupsEur', eur.groups], ['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps],
  ] as const) {
    if (entries.length) await tx.run(INSERT.into(entity).entries(entries));
  }
}

async function insertLines(tx: any, load_id: string, lines: PoLineStatusLine[]): Promise<void> {
  const { INSERT } = (cds as any).ql;
  for (const block of inBlocks(lines, LINE_BLOCK)) {
    await tx.run(INSERT.into('jod.core.LifecycleLines').entries(block.map((line) => ({ load_id, ...line }))));
  }
}

export async function buildLifecycle(
  db: any, load_id: string, poRows: OpenCommitmentRow[], poOptions: OpenCommitmentOptions,
  invoiceRows: InvoiceRow[], invoiceOptions: InvoiceOptions,
  paymentRows: PaymentStatusRow[], paymentOptions: PaymentStatusOptions,
): Promise<LifecyclePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Lifecycle currently accepts synthetic canonical ledgers only');
  if ([poOptions.date_from, poOptions.date_to, invoiceOptions.date_from, invoiceOptions.date_to].some((value) => value !== undefined)) {
    throw new Error('Lifecycle publication requires full-period canonical ledgers');
  }

  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const placesByCurrency = new Map<string, unknown>(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const requiredPrecision = new Map<string, number>();
  const checkPrecision = (currency: string, options: Record<string, number>, ctx: { company_code?: string; document?: string; item?: string } = {}): void => {
    const declared = options[currency] ?? 2;
    // TCURX split (F7): the reference and malformed failures are named RunProblems; only a declared
    // precision that disagrees with the load stays this measure's own error.
    const actual = rawCurrencyPlaces(currency, placesByCurrency, tcurxComplete,
      { ...ctx, table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
    if (declared !== actual ||
      requiredPrecision.has(currency) && requiredPrecision.get(currency) !== actual) {
      throw new Error('Lifecycle currency precision does not match this load');
    }
    requiredPrecision.set(currency, actual);
  };
  const checkCompany = (company: string, local: string, declared: Record<string, string>): void => {
    const master = localCurrencies.get(company);
    if (!master || master !== local || declared[company] !== master) {
      throw new Error('Lifecycle canonical company currency does not match this load');
    }
  };
  for (const row of poRows) {
    checkCompany(row.company_code, row.currency_local, poOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, poOptions.currency_decimals,
      { company_code: row.company_code, document: row.document_key, item: row.line_key });
  }
  for (const row of invoiceRows) {
    checkCompany(row.company_code, row.currency_local, invoiceOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, invoiceOptions.currency_decimals,
      { company_code: row.company_code, document: row.document_key, item: row.line_key });
  }
  for (const row of paymentRows) {
    checkCompany(row.company_code, row.currency_local, paymentOptions.company_currencies);
    for (const currency of [row.currency_document, row.currency_local]) checkPrecision(currency, paymentOptions.currency_decimals,
      { company_code: row.company_code, document: row.payment_key, item: row.line_key });
  }

  const result = calculateLifecycle(poRows, poOptions, invoiceRows, invoiceOptions, paymentRows, paymentOptions);
  const statuses = [
    ...result.po_line_statuses.map((group) => ({ load_id, group_kind: 'PO_LINE', company_code: group.company_code,
      category: group.category, dimension: group.dimension, status: group.status, currency: group.currency,
      line_count: group.line_count, document_net: group.document_net })),
    ...result.payment_statuses.map((group) => ({ load_id, group_kind: 'PAYMENT', company_code: group.company_code,
      category: group.origin, dimension: 'PAYMENT', status: group.status, currency: group.currency,
      line_count: group.invoice_count, document_net: group.document_net })),
  ];
  const lines = poLineStatusLines(poRows, result.po_line_statuses, poOptions.currency_decimals);
  const eur = await withEur(db, load_id, poRows, lines);
  await db.tx(async (tx: any) => {
    if (statuses.length) await tx.run(INSERT.into('jod.core.LifecycleStatusGroups').entries(statuses));
    await insertLines(tx, load_id, eur.lines);
    await insertEur(tx, eur);
    if (result.down_payments.length) await tx.run(INSERT.into('jod.core.LifecycleDownPayments').entries(
      result.down_payments.map((group) => ({ load_id, ...group }))));
  });
  return { ...result, lines };
}

export interface LifecycleStatusExpected {
  company_code: string; category: string; dimension: string; status: string; currency: string; lines: number | string; total: string;
}

/** The published result, plus whether an all-listed population explains an empty status set. */
export interface LifecyclePublication extends LifecycleResult { empty_explained?: boolean; lines?: PoLineStatusLine[] }

/**
 * The PO-line half of Lifecycle (delivery and invoice status of every PO line) from a load's own ledger. The source's Open
 * Commitment net and progress totals check the lines, and its status groups (lines and signed net per company, category,
 * dimension, status and currency) check every status. The payment half needs the invoice and payment ledgers and is not built
 * here: the result has no payment statuses and no down-payment counts.
 */
export async function buildLifecycleFromLoad(
  db: any, load_id: string, year: string,
  controls: Pick<OpenCommitmentOptions, 'controls' | 'progress_controls'>, expected: LifecycleStatusExpected[],
  run_id?: string,
): Promise<LifecyclePublication> {
  const { INSERT } = (cds as any).ql;
  const { rows, excluded, orphanRecords, base } = await openLedgerInput(db, load_id, year);
  // The net/progress controls take the listed rows out on both sides (§12 D2). The status groups stay a strict check:
  // an exclusion carries no delivery/invoice status, so a source status group that still holds a listed line refuses
  // with "Lifecycle statuses differ from the source for: <company> <category> <dimension> <status> <currency>".
  const groups = calculatePoLineStatuses(rows, { ...controls, ...base,
    control_adjustments: ledgerAdjustments(excluded),
    control_markers: ledgerMarkers(excluded, 'build') as OpenCommitmentOptions['control_markers'],
    progress_markers: ledgerMarkers(excluded, 'progress') as OpenCommitmentOptions['progress_markers'] });
  const key = (g: { company_code: string; category: string; dimension: string; status: string; currency: string }) =>
    JSON.stringify([g.company_code, g.category, g.dimension, g.status, g.currency]);
  // A population whose every PO line was listed has no valued status group and the source has none either:
  // the listed rows explain it (D2), and the stage may then carry no expected controls. A genuinely empty
  // status set without that explanation still refuses, as before.
  if (!expected.length && !groups.length && !base.empty_explained) throw new Error('No lifecycle statuses from the source');
  const ours = new Map(groups.map((g) => [key(g), g]));
  const theirs = new Map<string, LifecycleStatusExpected>();
  for (const row of expected) {
    const k = key(row);
    if (theirs.has(k)) throw new Error('Lifecycle source statuses repeat a group');
    theirs.set(k, row);
  }
  const differingKeys = [...new Set([...ours.keys(), ...theirs.keys()])].filter((k) => {
    const a = ours.get(k); const b = theirs.get(k);
    return !a || !b || a.line_count !== Number(b.lines) || !sameAmount(a.document_net, String(b.total));
  });
  if (differingKeys.length) {
    // Value-free diagnostic (counts only, never an amount): differing groups by dimension/status, split
    // into app-only, source-only, line-count and net mismatches, with each side's line total. A stale
    // materialized source table (EXP_LIFECYCLE, built from an older TR_LINE_EXP) shows up as source-only
    // groups or short source line counts; a rule fault shows up as counts/net mismatching inside shared
    // groups. The refusal itself is unchanged.
    const buckets = new Map<string, { dimension: string; status: string; groups: number; appOnly: number;
      sourceOnly: number; countMismatch: number; netMismatch: number; appLines: number; sourceLines: number }>();
    for (const k of differingKeys) {
      const [, , dimension, status] = JSON.parse(k) as string[];
      const bucketKey = JSON.stringify([dimension, status]);
      const bucket = buckets.get(bucketKey) ?? { dimension, status, groups: 0, appOnly: 0, sourceOnly: 0,
        countMismatch: 0, netMismatch: 0, appLines: 0, sourceLines: 0 };
      const a = ours.get(k); const b = theirs.get(k);
      bucket.groups += 1;
      if (!a) bucket.sourceOnly += 1;
      else if (!b) bucket.appOnly += 1;
      else {
        if (a.line_count !== Number(b.lines)) bucket.countMismatch += 1;
        if (!sameAmount(a.document_net, String(b.total))) bucket.netMismatch += 1;
      }
      bucket.appLines += a?.line_count ?? 0;
      bucket.sourceLines += b ? Number(b.lines) : 0;
      buckets.set(bucketKey, bucket);
    }
    const diagnostic = [...buckets.values()]
      .sort((x, y) => x.dimension.localeCompare(y.dimension) || x.status.localeCompare(y.status))
      .map((b) => `${b.dimension}/${b.status} groups=${b.groups} appOnly=${b.appOnly} sourceOnly=${b.sourceOnly} countMismatch=${b.countMismatch} netMismatch=${b.netMismatch} appLines=${b.appLines} sourceLines=${b.sourceLines}`)
      .join('; ');
    const differing = differingKeys.map((k) => JSON.parse(k).join(' '));
    throw new Error(`Lifecycle statuses differ from the source for: ${differing.slice(0, 10).join('; ')}${differing.length > 10 ? ` and ${differing.length - 10} more` : ''} [diagnostic (counts only, no amounts): ${diagnostic}]`);
  }
  const entries = groups.map((group) => ({ load_id, group_kind: 'PO_LINE', company_code: group.company_code,
    category: group.category, dimension: group.dimension, status: group.status, currency: group.currency,
    line_count: group.line_count, document_net: group.document_net }));
  const lines = poLineStatusLines(rows, groups, base.currency_decimals);
  const eur = await withEur(db, load_id, rows, lines);
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.LifecycleStatusGroups').entries(entries));
    await insertLines(tx, load_id, eur.lines);
    await insertEur(tx, eur);
    if (excluded.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(ledgerNotes(load_id, 'lifecycle', excluded)));
    // The exception counts, written with the rows they describe (§12): cleared with them by a rebuild.
    const data = ledgerDataNotes(load_id, 'lifecycle', excluded, orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  // Record-level exception report, after the build transaction and keyed by the run (§11.1 #4, §12).
  await persistLedgerProblems(db, run_id, 'lifecycle', excluded, orphanRecords);
  return { po_line_statuses: groups, payment_statuses: [], down_payments: [], empty_explained: base.empty_explained, lines };
}
