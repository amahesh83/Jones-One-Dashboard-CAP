import cds from '@sap/cds';
import { knownSource } from './load-source.ts';
import { calculateDownPaymentChains, chainInScope, countingStatus, DpcUnknownCodeError, postingDay, segmentMeasure, type DpcWindow } from './measures/downPaymentChains.ts';
import { compareDecimal, parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { parseRawAmount, rawCurrencyPlaces } from './problem-values.ts';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import { contribution, type MeasureException } from './measure-exceptions.ts';
import { chainsInEur } from './eur-dpc.ts';

type Counts = { company_code: string; chain_rows: number; document_rows: number; segment_rows: number };
type Inputs = { windows: DpcWindow; source_counts: Counts[]; fi_controls?: Record<string, string | undefined>[] };
type DpcResult = ReturnType<typeof calculateDownPaymentChains>;
/** The calculated result plus every listed row: the preflight's, then the identity_break segments of zeroed chains. */
export type DpcBuild = DpcResult & { exceptions: MeasureException[] };
const segmentKey = (row: any): string => [row.BUKRS, row.DPCNR, row.DCPNR, row.DPNRB, row.DPNRS].map((part) => String(part ?? '')).join('/');
const documentKey = (row: any): string => [row.BUKRS, row.DPCNR, row.DCPNR, row.DPNRB].map((part) => String(part ?? '')).join('/');
const AMOUNTS = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay'] as const;
const validDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const json = (value: unknown, width: number, field: string): string => {
  const result = JSON.stringify(value);
  if (Buffer.byteLength(result, 'utf8') > width) throw new Error(`DPC ${field} exceeds storage width`);
  return result;
};
const grossRequired = (measure: string | undefined): boolean =>
  measure === 'awaiting_release' || measure === 'retention_held';
/** Converts one counted segment with the TCURX shift: net always, and gross only where it is present. */
export function canonicalDpcSegment(row: any, precision: number, context: (field: string) => any): any {
  const net = shiftDecimal(parseRawAmount(row.AMT_DOCCUR_NET, context('AMT_DOCCUR_NET')), 2 - precision);
  const canonical: any = { ...row, AMT_DOCCUR_NET: toFixedDecimal(net, precision), AMT_DOCCUR_GROSS: row.AMT_DOCCUR_GROSS ?? null };
  if (!sapBlank(row.AMT_DOCCUR_GROSS)) {
    const gross = shiftDecimal(parseRawAmount(row.AMT_DOCCUR_GROSS, context('AMT_DOCCUR_GROSS')), 2 - precision);
    canonical.AMT_DOCCUR_GROSS = toFixedDecimal(gross, precision);
  }
  return canonical;
}

function validateWindows(windows: DpcWindow): void {
  const { period, running_total: running } = windows;
  if (![period.from, period.through, running.from, running.through].every(validDay) ||
    period.from > period.through || running.from > period.from || running.through !== period.through) {
    throw new Error('DPC windows must be valid, the running total cannot start after the period, and both must end together');
  }
}

export async function buildDpc(db: any, load_id: string, inputs: Inputs): Promise<DpcBuild> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  validateWindows(inputs.windows);
  const companies = [...new Set(inputs.source_counts.map((row) => row.company_code))].sort();
  if (!companies.length || companies.length !== inputs.source_counts.length ||
    inputs.source_counts.some((row) => !/^[A-Z0-9]{1,4}$/.test(row.company_code) ||
      [row.chain_rows, row.document_rows, row.segment_rows].some((n) => !Number.isInteger(n) || n < 0))) {
    throw new Error('DPC source coverage must give unique companies and nonnegative integer row counts');
  }
  const clientRows = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: load.source, MANDT: load.client }));
  const [companiesRaw, placesRaw, chainsRaw, documentsRaw, segmentsRaw] = await Promise.all([
    clientRows('T001'), db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
    clientRows('SAPPCE_TDPC01'), clientRows('SAPPCE_TDPC20'), clientRows('SAPPCE_TDPC21'),
  ]);
  const companyRows = companiesRaw.filter((row: any) => companies.includes(row.BUKRS));
  if (new Set(companyRows.map((row: any) => row.BUKRS)).size !== companies.length) throw new Error('DPC source coverage names an unknown company');
  // T001 is configuration: a company without a usable currency stops the build, and every company is named.
  const companyCurrency = new Map<string, string>(companyRows.map((row: any): [string, string] =>
    [String(row.BUKRS), sapBlank(row.WAERS) ? '' : String(row.WAERS).trim()]));
  const noCurrency = companies.filter((company) => !companyCurrency.get(company));
  if (noCurrency.length) throw new RunProblem('company_currency_missing', noCurrency.map((company) => ({ company_code: company, table_name: 'T001', field_name: 'WAERS' })));
  const badCurrency = companies.filter((company) => !/^[A-Z]{3}$/.test(companyCurrency.get(company) ?? ''));
  if (badCurrency.length) throw new RunProblem('malformed_value', badCurrency.map((company) => ({ company_code: company, table_name: 'T001', field_name: 'WAERS', value: companyCurrency.get(company) })));
  const selected = (rows: any[]) => rows.filter((row) => companies.includes(row.BUKRS));
  const chains = selected(chainsRaw); const documents = selected(documentsRaw); const segments = selected(segmentsRaw);
  for (const expected of inputs.source_counts) {
    const count = (rows: any[]) => rows.filter((row) => row.BUKRS === expected.company_code).length;
    if (count(chains) !== expected.chain_rows || count(documents) !== expected.document_rows || count(segments) !== expected.segment_rows) {
      throw new Error(`DPC source coverage does not match for ${expected.company_code}`);
    }
  }
  // Checked when a currency is looked up, not for the whole table: QAS TCURX holds rows for keys that are no currency in use (11 to 14 with 11 to 14 places).
  // The shared helper (srv/source-values.ts) owns the lookup and the missing-currency default.
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const rawPlaces = new Map<string, unknown>(placesRaw.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  // TCURX split (F7): an incomplete extract is reference_table_incomplete, an unusable CURRDEC
  // malformed_value -- both named, never the shared helper's bare sentence.
  const placesOf = (currency: string, ctx: { company_code?: string; document?: string; item?: string } = {}): number =>
    rawCurrencyPlaces(currency, rawPlaces, tcurxComplete, { ...ctx, table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });

  // Eligibility-aware preflight: only a segment SAP would count is checked for a currency, a date or an amount.
  // Parked documents are skipped before any parse; every other skipped segment is listed for its own reason.
  const chainByKey = new Map<string, any>();
  const chainAll = new Map<string, any>();
  for (const chain of chains) {
    chainAll.set(`${chain.BUKRS}/${chain.DPCNR}`, chain);
    if (chainInScope(chain)) chainByKey.set(`${chain.BUKRS}/${chain.DPCNR}`, chain);
  }
  const documentByKey = new Map<string, any>();
  for (const document of documents) if (!documentByKey.has(documentKey(document))) documentByKey.set(documentKey(document), document);
  const windowHas = (day: string): boolean =>
    (day >= inputs.windows.period.from && day <= inputs.windows.period.through) ||
    (day >= inputs.windows.running_total.from && day <= inputs.windows.running_total.through);
  const exceptions: MeasureException[] = [];
  const countedRows = new Set<string>();
  const segmentCtx = (row: any, field_name: string) => ({ company_code: String(row.BUKRS), table_name: 'SAPPCE_TDPC21',
    field_name, document: String(row.DCPNR ?? row.DPCNR ?? ''), item: String(row.DPNRS ?? row.DPNRB ?? '') });
  const listed = (code: string, row: any, table_name: string, field_name: string, value: string | undefined,
    contributions: MeasureException['contributions'] = []) => {
    exceptions.push({ code, record: { company_code: String(row.BUKRS), table_name, field_name,
      document: String(row.DCPNR ?? row.DPCNR ?? ''), item: String(row.DPNRS ?? row.DPNRB ?? ''), value, count: 1 }, contributions });
  };
  for (const row of segments) {
    const company = String(row.BUKRS);
    const doc = documentByKey.get(documentKey(row));
    const chain = chainByKey.get(`${company}/${row.DPCNR}`);
    if (!doc) { listed('missing_document', row, 'SAPPCE_TDPC21', 'DCPNR', String(row.DCPNR ?? '(blank)')); continue; }
    const status = countingStatus(doc.DOC_STAT);
    if (status === 'parked') { listed('status_2_excluded', row, 'SAPPCE_TDPC20', 'DOC_STAT', '2'); continue; }
    if (status === 'no_rule') { listed('no_counting_rule', row, 'SAPPCE_TDPC20', 'DOC_STAT', String(doc.DOC_STAT ?? '(blank)')); continue; }
    if (!chain) { listed('chain_outside_scope', row, 'SAPPCE_TDPC01', 'KOART', String(chainAll.get(`${company}/${row.DPCNR}`)?.KOART ?? '(no chain)')); continue; }
    let day: string | null;
    try {
      day = postingDay(doc.PSTNG_DATE);
    } catch {
      throw new RunProblem('malformed_value', [{ company_code: company, table_name: 'SAPPCE_TDPC20', field_name: 'PSTNG_DATE',
        document: String(row.DCPNR ?? ''), item: String(row.DPNRB ?? ''), value: String(doc.PSTNG_DATE) }]);
    }
    if (!day) {
      listed('blank_mandatory_date', row, 'SAPPCE_TDPC20', 'PSTNG_DATE', '(blank)',
        [contribution({ set: 'total', company_code: company, basis: 'UNVALUED', currency: 'XXX' })]);
      continue;
    }
    if (!windowHas(day)) continue;
    const measure = segmentMeasure(row, doc);
    if (!measure) { listed('segment_rule_excluded', row, 'SAPPCE_TDPC21', 'DPCPT', String(row.DPCPT ?? '(blank)')); continue; }
    const currency = sapBlank(row.CURRENCY) ? '' : String(row.CURRENCY).trim();
    if (!currency) {
      listed('blank_document_currency', row, 'SAPPCE_TDPC21', 'CURRENCY', '(blank)',
        [contribution({ set: 'total', company_code: company, basis: 'UNVALUED', period: day.slice(0, 7), currency: 'XXX' })]);
      continue;
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new RunProblem('malformed_value', [{ company_code: company, table_name: 'SAPPCE_TDPC21', field_name: 'CURRENCY',
        document: String(row.DCPNR ?? ''), item: String(row.DPNRS ?? ''), value: currency }]);
    }
    placesOf(currency, segmentCtx(row, 'CURRENCY'));
    // A blank or malformed amount on a selected (counted) segment is a named STOP; a parked or
    // otherwise excluded segment is never parsed (§12 D1: parked stays excluded).
    parseRawAmount(row.AMT_DOCCUR_NET, { ...segmentCtx(row, 'AMT_DOCCUR_NET'), currency_document: currency });
    if (grossRequired(measure)) {
      parseRawAmount(row.AMT_DOCCUR_GROSS, { ...segmentCtx(row, 'AMT_DOCCUR_GROSS'), currency_document: currency });
    }
    countedRows.add(segmentKey(row));
  }
  const canonicalSegments = segments.map((row) => {
    if (!countedRows.has(segmentKey(row))) return row;
    const precision = placesOf(String(row.CURRENCY).trim(), segmentCtx(row, 'CURRENCY'));
    return canonicalDpcSegment(row, precision, (field) => segmentCtx(row, field));
  });
  let result: ReturnType<typeof calculateDownPaymentChains>;
  try {
    result = calculateDownPaymentChains(chains, documents, canonicalSegments, inputs.windows, inputs.fi_controls ?? []);
  } catch (error) {
    if (!(error instanceof DpcUnknownCodeError)) throw error;
    const raw = error.row[error.field];
    const record: ProblemRecord = {
      company_code: error.row.BUKRS ? String(error.row.BUKRS) : undefined,
      table_name: error.row.DCPNR ? 'SAPPCE_TDPC21' : 'FI-CONTROL', field_name: error.field,
      document: String(error.row.DCPNR ?? error.row.DPCNR ?? ''), item: String(error.row.DPNRS ?? error.row.DPNRB ?? ''),
      value: error.value || '(blank)',
    };
    throw new RunProblem(raw != null && typeof raw !== 'string' ? 'malformed_value' : 'unknown_code', [record]);
  }
  // Identity Option A lists each counted segment of a zeroed chain once; the valued K/J contributions show what the
  // FI control would need to drop for a hand reconciliation (the published verdict stays the pinned ledger - control).
  const identityExceptions: MeasureException[] = result.identity_rows.map((row) => {
    const [, , document, documentLine, segmentLine] = row.row_key.split('/');
    const contributions = row.period_run && (row.measure === 'awaiting_release' || row.measure === 'retention_held')
      ? [contribution({ set: row.measure === 'awaiting_release' ? 'fi_awaiting' : 'fi_retention', company_code: row.company,
        basis: 'DOCUMENT', period: row.day.slice(0, 7), currency: row.currency, amount: row.amount })]
      : [];
    return { code: 'identity_break',
      record: { company_code: row.company, table_name: 'SAPPCE_TDPC21', field_name: 'DPCPT', document, item: segmentLine ?? documentLine,
        value: row.measure, amount_document: row.amount, currency_document: row.currency, count: 1 },
      contributions };
  });
  const allExceptions = [...exceptions, ...identityExceptions];
  const diagnostics = ['awaiting_ledger', 'awaiting_control', 'awaiting_difference',
    'retention_ledger', 'retention_control', 'retention_difference'] as const;
  const validateAmount = (currency: string, value: string | null, field: string): void => {
    if (value === null) return;
    const precision = placesOf(currency);
    if (compareDecimal(parseDecimal(value), parseDecimal(toFixedDecimal(parseDecimal(value), precision))) !== 0) {
      throw new Error(`DPC ${field} exceeds currency precision`);
    }
  };
  for (const row of result.groups) {
    for (const field of diagnostics) validateAmount(row.currency, row.reconciliation[
      field.startsWith('awaiting') ? 'awaiting_release' : 'retention_held'][field.endsWith('ledger') ? 'ledger'
        : field.endsWith('control') ? 'control' : 'difference'], field);
    for (const field of diagnostics) validateAmount(row.currency, row.gross_reconciliation[
      field.startsWith('awaiting') ? 'awaiting_release' : 'retention_held'][field.endsWith('ledger') ? 'ledger'
        : field.endsWith('control') ? 'control' : 'difference'], field);
  }
  // The adjusted views are exported beside the raw ones: they must fit the currency too.
  for (const row of [...result.adjusted_controls, ...result.gross_adjusted_controls]) for (const field of ['control', 'adjustment', 'adjusted_control', 'adjusted_difference'] as const) {
    validateAmount(row.currency, row[field], field);
  }
  for (const row of [...result.groups, ...result.chains]) for (const field of AMOUNTS) {
    validateAmount(row.currency, row[field], field);
  }
  const coverage = inputs.source_counts.map((row) => ({ load_id, ...row,
    period_from: inputs.windows.period.from, period_through: inputs.windows.period.through,
    running_from: inputs.windows.running_total.from, running_through: inputs.windows.running_total.through }));
  // The adjusted view the group verdict is judged on, persisted beside the raw FI line so a mismatch is never
  // published without the adjustment that explains it (a listed K/J segment of a zeroed chain).
  const adjustedByKey = new Map(result.adjusted_controls.map((row) => [`${row.company}/${row.currency}/${row.account}`, row]));
  const adjustedOf = (company: string, currency: string, account: 'awaiting_release' | 'retention_held') => {
    const row = adjustedByKey.get(`${company}/${currency}/${account}`);
    if (!row) throw new Error(`DPC adjusted control missing for ${company}/${currency}/${account}`);
    return row;
  };
  const groupRows = result.groups.map((row) => {
    const awaiting = adjustedOf(row.company, row.currency, 'awaiting_release');
    const retention = adjustedOf(row.company, row.currency, 'retention_held');
    return { load_id, company_code: row.company, currency: row.currency,
      certified_period: row.certified_period, certified_running_total: row.certified_running_total,
      awaiting_release: row.awaiting_release, released: row.released, payable: row.payable, retention_held: row.retention_held,
      paid: row.paid, still_to_pay: row.still_to_pay, reconciliation_verdict: row.reconciliation.verdict,
      awaiting_ledger: row.reconciliation.awaiting_release.ledger, awaiting_control: row.reconciliation.awaiting_release.control,
      awaiting_difference: row.reconciliation.awaiting_release.difference, awaiting_verdict: row.reconciliation.awaiting_release.verdict,
      awaiting_adjustment: awaiting.adjustment, awaiting_adjusted_control: awaiting.adjusted_control,
      awaiting_adjusted_difference: awaiting.adjusted_difference, awaiting_adjusted_verdict: awaiting.verdict,
      retention_ledger: row.reconciliation.retention_held.ledger, retention_control: row.reconciliation.retention_held.control,
      retention_difference: row.reconciliation.retention_held.difference, retention_verdict: row.reconciliation.retention_held.verdict,
      retention_adjustment: retention.adjustment, retention_adjusted_control: retention.adjusted_control,
      retention_adjusted_difference: retention.adjusted_difference, retention_adjusted_verdict: retention.verdict };
  });
  const chainRows = result.chains.map((row) => ({ load_id, company_code: row.company, currency: row.currency, chain_id: row.chain,
    purchase_order: row.purchase_order, purchase_order_item: row.purchase_order_item, vendor_code: row.vendor,
    flags: json(row.flags, 4000, 'flags'), ...Object.fromEntries(AMOUNTS.map((field) => [field, row[field]])),
    eur_original_currency: row.currency, eur_date: inputs.windows.period.through }));
  const groupKeyRows = result.groups.flatMap((row) => row.contributing_row_keys.map((row_key) => ({
    load_id, company_code: row.company, currency: row.currency, row_key,
  })));
  const chainKeyRows = result.chains.flatMap((row) => row.contributing_row_keys.map((row_key) => ({
    load_id, company_code: row.company, currency: row.currency, chain_id: row.chain, row_key,
  })));
  // Group currency EUR (decision 37): every figure at the rate of the period end.
  const eur = await chainsInEur(db, load_id, chainRows as any[], inputs.windows.period.through);
  const KEY_BATCH = 500;
  await db.tx(async (tx: any) => {
    const insertKeys = async (target: string, rows: any[]) => {
      for (let start = 0; start < rows.length; start += KEY_BATCH) {
        await tx.run(INSERT.into(target).entries(rows.slice(start, start + KEY_BATCH)));
      }
    };
    if (coverage.length) await tx.run(INSERT.into('jod.core.DpcCoverage').entries(coverage));
    if (groupRows.length) await tx.run(INSERT.into('jod.core.DpcGroups').entries(groupRows));
    if (chainRows.length) await tx.run(INSERT.into('jod.core.DpcChains').entries(chainRows));
    await insertKeys('jod.core.DpcGroupKeys', groupKeyRows);
    await insertKeys('jod.core.DpcChainKeys', chainKeyRows);
    await insertKeys('jod.core.DpcChainsEur', eur.chains);
    await insertKeys('jod.core.DpcGroupsEur', eur.groups);
    await insertKeys('jod.core.EurRatesUsed', eur.used);
    await insertKeys('jod.core.EurGaps', eur.gaps);
  });
  return { ...result, exceptions: allExceptions };
}

export type DpcPublication = DpcResult & { source_counts: Counts[]; windows: DpcWindow; exceptions?: MeasureException[] };
