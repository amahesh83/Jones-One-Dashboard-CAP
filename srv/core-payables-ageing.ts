import cds from '@sap/cds';
import { calculatePayablesAgeing, type PayablesAgeRow, type PayablesAgeingSettings } from './measures/payablesAgeing.ts';
import { addDecimal, parseDecimal, shiftDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { addTo } from './group.ts';
import { insertPayablesAgeingEur, payablesAgeingEur } from './payables-ageing-eur.ts';
import { MIGRATION_DOCUMENT_TYPES } from './migration-types.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import {
  assertIndicator, compositeValue, dateProblem, loadYearFor, parseRawAmount, rawCurrencyPlaces, stopped, type RawContext,
} from './problem-values.ts';

const BASES = new Set(['DOCUMENT', 'LOCAL']);
const marker = (company_code: string, basis: string, currency: string) => JSON.stringify([company_code, basis, currency]);

export type PayablesAgeControl = {
  company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; as_of: string;
  source_rows: number; open_rows: number; cleared_rows: number;
};
export type PayablesAgeGroup = {
  company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; bucket: string;
  age_basis: 'posting_date'; as_of: string; total_text: string; line_count: number;
};
export type PayablesAgeCoverage = PayablesAgeControl & {
  age_basis: 'posting_date'; as_of: string; eligible_rows: number; zero_open_rows: number;
};
export type PayablesAgePublication = { groups: PayablesAgeGroup[]; coverage: PayablesAgeCoverage[] };

const sourceText = (value: unknown): string => (sapBlank(value) ? '' : String(value).trim());
const headerKeyOf = (row: any) => `${String(row.BUKRS)}\0${String(row.GJAHR)}\0${String(row.BELNR)}`;
const documentNumberOf = (row: any) => `${String(row.BUKRS)}\0${String(row.BELNR)}`;
const itemKeyOf = (row: any) => `${String(row.BUKRS)}\0${String(row.GJAHR)}\0${String(row.BELNR)}\0${String(row.BUZEI)}`;

function problemRecord(fields: Record<string, unknown>): ProblemRecord {
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) record[key] = value;
  return record as ProblemRecord;
}

/** A SAP DATS field as YYYY-MM-DD, or undefined for blank/00000000; present invalid values stop as malformed_value. */
function sapDay(value: unknown, source: { table_name: string; row: any; field_name: string }): string | undefined {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text) || text === '00000000') return undefined;
  const ctx: RawContext = {
    company_code: source.row?.BUKRS ? String(source.row.BUKRS) : undefined,
    table_name: source.table_name, field_name: source.field_name,
    document: source.row?.BELNR ? String(source.row.BELNR) : undefined,
    item: source.row?.BUZEI ? String(source.row.BUZEI) : undefined,
  };
  if (text.startsWith('0000')) {
    throw new RunProblem('malformed_value', [problemRecord({
      company_code: ctx.company_code, table_name: ctx.table_name, field_name: ctx.field_name,
      document: ctx.document, item: ctx.item, value: text,
    })]);
  }
  const checked = dateProblem(text, ctx);
  if (checked.kind === 'invalid') throw checked.problem;
  return checked.kind === 'ok' ? checked.iso : undefined;
}

function requiredHeaderDay(header: any, field_name: 'BUDAT'): string {
  const iso = sapDay(header[field_name], { table_name: 'BKPF', row: header, field_name });
  if (iso === undefined) {
    throw new RunProblem('blank_mandatory_date', [problemRecord({
      company_code: String(header.BUKRS), table_name: 'BKPF', field_name,
      document: String(header.BELNR), value: '(blank)',
    })], 'STOP', 'build');
  }
  return iso;
}

function validAsOf(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Payables ageing as_of must be a valid YYYY-MM-DD date inside the load fiscal year; the source loads only documents of that year');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Payables ageing as_of must be a valid YYYY-MM-DD date inside the load fiscal year; the source loads only documents of that year');
  }
  return value;
}

/** Looks up the reversed document by company and document number, preferring the same fiscal year; ambiguity is not guessed. */
function reversalTarget(byNumber: Map<string, any[]>, company: string, document: string, year: string): any | undefined {
  const candidates = byNumber.get(`${company}\0${document}`) ?? [];
  if (!candidates.length) return undefined;
  const sameYear = candidates.filter((candidate) => String(candidate.GJAHR) === String(year));
  if (sameYear.length === 1) return sameYear[0];
  if (sameYear.length > 1) return undefined;
  return candidates.length === 1 ? candidates[0] : undefined;
}

const addCount = (counts: Map<string, number>, company: string): void => {
  counts.set(company, (counts.get(company) ?? 0) + 1);
};

type ReversalLinks = {
  pairs: { from: string; to: string; contradicts: boolean }[];
  /** Headers at either end of a link whose two ends are both in the load. */
  linked: Set<string>;
  /** Headers whose link names a document the load does not hold, or not only one. */
  outside: Set<string>;
};

function reversalLinks(headers: any[], byNumber: Map<string, any[]>): ReversalLinks {
  const links: ReversalLinks = { pairs: [], linked: new Set(), outside: new Set() };
  for (const header of headers) {
    if (sapBlank(header.STBLG)) continue;
    const from = headerKeyOf(header);
    const target = reversalTarget(byNumber, String(header.BUKRS), sourceText(header.STBLG), String(header.GJAHR));
    if (!target) {
      links.outside.add(from);
      continue;
    }
    const to = headerKeyOf(target);
    const back = sapBlank(target.STBLG) ? '' : sourceText(target.STBLG);
    links.pairs.push({ from, to, contradicts: from === to || (back !== '' && back !== sourceText(header.BELNR)) });
    links.linked.add(from);
    links.linked.add(to);
  }
  return links;
}

/**
 * Every header joined, directly or through other links, to a contradiction: a chain, a document naming itself, or
 * one document reversed by two.
 */
function conflictingHeaders({ pairs }: ReversalLinks): Set<string> {
  const joined = new Map<string, string[]>();
  const namedBy = new Map<string, number>();
  for (const { from, to } of pairs) {
    addTo(joined, from, to);
    addTo(joined, to, from);
    namedBy.set(to, (namedBy.get(to) ?? 0) + 1);
  }
  const found = new Set<string>();
  for (const { from, to, contradicts } of pairs) {
    if (contradicts || namedBy.get(to)! > 1) found.add(from).add(to);
  }
  // A set grows while it is walked, so each header joined to a found one is found once.
  for (const key of found) for (const next of joined.get(key) ?? []) found.add(next);
  return found;
}

interface NoteRow {
  measure: string;
  company_code: string;
  table_name: string;
  field_name: string;
  reason: string;
  outcome: 'LIST' | 'BUCKET';
  currency_document: string;
  items: number;
  amount_document: string | null;
}

const PAYABLES_NOTE_MEASURE = 'payables-ageing';

/**
 * Reconstruct the open vendor item position at `as_of` from the load's RAW SAP tables
 * (BSIK, BSAK, BKPF, T001, TCURX) and aggregate it into Payables age buckets. Age is whole days
 * from the accounting document's posting date (BKPF-BUDAT) only; due-date ageing is unavailable
 * because those fields are not in RAW. A stale or missing setting refuses; nothing is defaulted.
 */
export async function buildPayablesAgeingFromLoad(
  db: any, load_id: string,
  options: { settings: PayablesAgeingSettings; as_of: string; run_id?: string },
): Promise<PayablesAgePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  if (!options?.settings?.age_basis) {
    throw new Error('Supplier invoice ageing is unavailable: Finance decision 0.9 must set the invoice-age basis');
  }
  if (options.settings.age_basis !== 'posting_date') {
    throw new Error('Supplier invoice ageing has an unsupported age basis');
  }
  const asOf = validAsOf(options.as_of);

  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where(
    table === 'TCURX' ? { load_id } : { load_id, MANDT: load.client },
  ));
  const [open, cleared, headers, companies, currencies] = await Promise.all([
    read('BSIK'), read('BSAK'), read('BKPF'), read('T001'), read('TCURX'),
  ]);

  let loadYear = await loadYearFor(db, load_id);
  if (!loadYear) {
    const years = new Set<string>();
    for (const row of [...headers, ...open, ...cleared]) {
      const year = String(row.GJAHR ?? '');
      if (/^\d{4}$/.test(year)) years.add(year);
    }
    if (years.size === 1) loadYear = [...years][0]!;
    else throw new Error('Payables ageing cannot determine the load fiscal year; a key date is supported only inside the loaded fiscal year');
  }
  if (asOf.slice(0, 4) !== loadYear) {
    throw new Error(`Payables ageing supports key dates only inside the load fiscal year ${loadYear}; the source holds only that year's documents`);
  }

  const headerByKey = new Map<string, any>();
  const byNumber = new Map<string, any[]>();
  for (const header of headers) {
    const key = headerKeyOf(header);
    if (headerByKey.has(key)) throw new Error('Duplicate Payables ageing accounting document header');
    headerByKey.set(key, header);
    addTo(byNumber, documentNumberOf(header), header);
  }

  const source = [...open, ...cleared];
  const itemsByHeader = new Map<string, number>();
  for (const item of source) {
    const key = `${String(item.BUKRS)}\0${String(item.GJAHR)}\0${String(item.BELNR)}`;
    itemsByHeader.set(key, (itemsByHeader.get(key) ?? 0) + 1);
  }

  // Whether an item is open is decided by its clearing date alone, as FBL1N does: SAP clears the items of a
  // reversal itself. The links of BKPF-STBLG therefore change no figure. They are read so that nothing about them
  // is silent: links that contradict each other, and open items that carry one, are recorded.
  const links = reversalLinks(headers, byNumber);
  const conflicting = conflictingHeaders(links);
  if ([...conflicting].some((key) => itemsByHeader.has(key))) {
    throw new Error('Payables ageing reversal links are chained or conflicting');
  }

  const localCurrency: Record<string, string> = Object.fromEntries(companies.map((row: any) => [
    String(row.BUKRS), sourceText(row.WAERS),
  ]));
  const companyCodes = [...new Set(source.map((item: any) => String(item.BUKRS)))].sort();
  const noCompanyCurrency = companyCodes.filter((company) => !localCurrency[company]);
  if (noCompanyCurrency.length) {
    throw new RunProblem('company_currency_missing', noCompanyCurrency.map((company_code) => ({
      company_code, table_name: 'T001', field_name: 'WAERS',
    })), 'STOP', 'build');
  }
  const badCompanyCurrency = companyCodes.filter((company) => !/^[A-Z]{3}$/.test(localCurrency[company]!));
  if (badCompanyCurrency.length) {
    throw new RunProblem('malformed_value', badCompanyCurrency.map((company_code) => ({
      company_code, table_name: 'T001', field_name: 'WAERS', value: localCurrency[company_code],
    })), 'STOP', 'build');
  }

  const decimals: Record<string, unknown> = Object.fromEntries(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const currencyDecimals: Record<string, number> = {};

  const rows: PayablesAgeRow[] = [];
  const coverage = new Map<string, {
    company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string;
    source_rows: number; open_rows: number; cleared_rows: number;
  }>();
  const specialGl = new Map<string, { company_code: string; currency: string; items: number; amount: Decimal }>();
  const futureCounts = new Map<string, number>();
  const openWithTargetOutside = new Map<string, number>();
  const openWithLink = new Map<string, number>();
  const seen = new Set<string>();

  const amountContext = (item: any, field_name: string, currency: string): RawContext => ({
    company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name,
    document: String(item.BELNR), item: String(item.BUZEI), currency_document: currency,
  });
  const signedAmount = (item: any, field_name: 'WRBTR' | 'DMBTR', currency: string, sign: number): string => {
    const ctx = amountContext(item, field_name, currency);
    const parsed = parseRawAmount(item[field_name], ctx);
    const places = rawCurrencyPlaces(currency, decimals, tcurxComplete, {
      ...ctx, table_name: 'TCURX', field_name: 'CURRDEC',
    });
    currencyDecimals[currency] = places;
    const shifted = shiftDecimal(parsed, 2 - places);
    const signed = sign < 0 ? { coefficient: -shifted.coefficient, scale: shifted.scale } : shifted;
    return toFixedDecimal(signed, places);
  };

  for (const item of source) {
    const company = String(item.BUKRS);
    const itemKey = itemKeyOf(item);
    if (seen.has(itemKey)) throw new Error('A Payables ageing vendor item is both open and cleared');
    seen.add(itemKey);

    const headerKey = `${String(item.BUKRS)}\0${String(item.GJAHR)}\0${String(item.BELNR)}`;
    const header = headerByKey.get(headerKey);
    if (!header) {
      throw stopped('orphan_item', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'BELNR',
        document: String(item.BELNR), item: String(item.BUZEI),
        value: compositeValue({ gjahr: item.GJAHR == null ? null : String(item.GJAHR) }),
      })]);
    }
    const postingDate = requiredHeaderDay(header, 'BUDAT');
    if (postingDate > asOf) {
      futureCounts.set(company, (futureCounts.get(company) ?? 0) + 1);
      continue;
    }

    assertIndicator(item.SHKZG, ['S', 'H'], {
      company_code: company, table_name: 'BSIK/BSAK', field_name: 'SHKZG',
      document: String(item.BELNR), item: String(item.BUZEI),
    });
    const sign = item.SHKZG === 'H' ? 1 : -1;

    const documentCurrency = sourceText(item.WAERS);
    if (!documentCurrency) {
      throw new RunProblem('blank_document_currency', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: '(blank)',
      })], 'STOP', 'build');
    }
    if (!/^[A-Z]{3}$/.test(documentCurrency)) {
      throw new RunProblem('malformed_value', [problemRecord({
        company_code: company, table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: String(item.WAERS),
      })], 'STOP', 'build');
    }
    const companyCurrency = localCurrency[company]!;

    const documentAmount = signedAmount(item, 'WRBTR', documentCurrency, sign);
    const localAmount = signedAmount(item, 'DMBTR', companyCurrency, sign);

    const clearingDate = sapDay(item.AUGDT, { table_name: 'BSIK/BSAK', row: item, field_name: 'AUGDT' });
    const open = clearingDate === undefined || clearingDate > asOf;

    // Standard SAP special G/L items are shown separately, never counted in the normal payable
    // ageing (FBL1N rule, owner decision 33). They are not Jones down-payment chains: those are
    // the /SAPPCE DPC tables and their own measure (docs/measures/down-payment-chains.md).
    if (!sapBlank(item.UMSKZ)) {
      if (open) {
        const key = `${company}\0${documentCurrency}`;
        const current = specialGl.get(key) ?? { company_code: company, currency: documentCurrency, items: 0, amount: parseDecimal('0') };
        current.items += 1;
        current.amount = addDecimal(current.amount, parseDecimal(documentAmount));
        specialGl.set(key, current);
      }
      continue;
    }

    if (open && links.outside.has(headerKey)) addCount(openWithTargetOutside, company);
    else if (open && links.linked.has(headerKey)) addCount(openWithLink, company);

    const itemState = open ? 'OPEN' : 'CLEARED';
    const migrated = MIGRATION_DOCUMENT_TYPES.includes(sourceText(header.BLART));
    const documentKey = `${String(item.GJAHR)}${String(item.BELNR)}`;
    if (documentKey.length > 20) throw new Error('Payables ageing keys exceed CORE storage width');
    const lineKey = String(item.BUZEI);

    for (const [basis, currency, amount] of [
      ['DOCUMENT', documentCurrency, documentAmount],
      ['LOCAL', companyCurrency, localAmount],
    ] as const) {
      rows.push({
        company_code: company, document_key: documentKey, line_key: lineKey, item_state: itemState,
        dates: { posting_date: postingDate }, basis, currency, open_amount: amount, migrated,
      });
      const key = marker(company, basis, currency);
      const current = coverage.get(key) ?? {
        company_code: company, basis, currency, source_rows: 0, open_rows: 0, cleared_rows: 0,
      };
      current.source_rows += 1;
      if (open) current.open_rows += 1;
      else current.cleared_rows += 1;
      coverage.set(key, current);
    }
  }

  let calculated: ReturnType<typeof calculatePayablesAgeing>;
  try {
    calculated = calculatePayablesAgeing(rows, {
      settings: options.settings, as_of: asOf, currencyDecimals,
    });
  } catch {
    // Calculator diagnostics may name FI row keys. Keep them in memory and out of logs/errors.
    throw new Error('Payables ageing rejected the reconstructed as-of position');
  }

  const eligible = new Map<string, number>();
  const groups: PayablesAgeGroup[] = calculated.groups.map((group) => {
    const key = marker(group.company_code, group.basis, group.currency);
    if (!coverage.has(key)) throw new Error('Payables ageing group lacks source coverage');
    eligible.set(key, (eligible.get(key) ?? 0) + group.line_count);
    return {
      company_code: group.company_code, basis: group.basis, currency: group.currency,
      bucket: group.bucket, age_basis: calculated.age_basis, as_of: calculated.as_of,
      total_text: group.total, line_count: group.line_count,
    };
  });
  const basisOrder = { DOCUMENT: 0, LOCAL: 1 } as const;
  const coverageRows: PayablesAgeCoverage[] = [...coverage.entries()]
    .sort(([, left], [, right]) => basisOrder[left.basis] - basisOrder[right.basis] ||
      left.company_code.localeCompare(right.company_code) || left.currency.localeCompare(right.currency))
    .map(([key, current]) => {
      const eligibleRows = eligible.get(key) ?? 0;
      if (eligibleRows > current.open_rows) throw new Error('Payables ageing eligible count exceeds open source rows');
      return {
        ...current, age_basis: calculated.age_basis, as_of: calculated.as_of,
        eligible_rows: eligibleRows, zero_open_rows: current.open_rows - eligibleRows,
      };
    });

  const notes: NoteRow[] = [];
  for (const [company, items] of [...futureCounts].sort(([a], [b]) => a.localeCompare(b))) {
    notes.push({
      measure: PAYABLES_NOTE_MEASURE, company_code: company, table_name: 'BKPF', field_name: 'BUDAT',
      reason: 'posted_after_as_of', outcome: 'LIST', currency_document: '', items, amount_document: null,
    });
  }
  const conflictingCounts = new Map<string, number>();
  for (const key of conflicting) addCount(conflictingCounts, String(headerByKey.get(key).BUKRS));
  for (const [reason, outcome, counts] of [
    ['reversal_links_conflicting', 'LIST', conflictingCounts], // documents, none with a supplier item
    ['reversal_target_missing', 'BUCKET', openWithTargetOutside], // open items, counted in the payable
    ['open_with_reversal_link', 'BUCKET', openWithLink], // open items, counted in the payable
  ] as const) {
    for (const [company, items] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
      notes.push({
        measure: PAYABLES_NOTE_MEASURE, company_code: company, table_name: 'BKPF', field_name: 'STBLG',
        reason, outcome, currency_document: '', items, amount_document: null,
      });
    }
  }
  for (const [, note] of [...specialGl].sort(([a], [b]) => a.localeCompare(b))) {
    notes.push({
      measure: PAYABLES_NOTE_MEASURE, company_code: note.company_code, table_name: 'BSIK/BSAK', field_name: 'UMSKZ',
      reason: 'special_gl_item', outcome: 'BUCKET', currency_document: note.currency, items: note.items,
      amount_document: toFixedDecimal(note.amount, note.amount.scale),
    });
  }

  const publication: PayablesAgePublication = { groups, coverage: coverageRows };
  const eur = await payablesAgeingEur(db, load_id, calculated.as_of, calculated.age_basis, rows, calculated.groups);
  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    if (!currentLoad) throw new Error('Unknown load');
    const [existing] = await tx.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id }));
    if (existing) throw new Error('Payables ageing load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.PayablesAgeGroups').entries(groups.map((row) => ({ ...row, load_id }))));
    if (coverageRows.length) {
      await tx.run(INSERT.into('jod.core.PayablesAgeCoverage').entries(coverageRows.map((row) => ({ ...row, load_id }))));
    }
    if (notes.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(notes.map((row) => ({ ...row, load_id }))));
    await insertPayablesAgeingEur(tx, eur);
  });
  return publication;
}

/** Accept already reconstructed synthetic positions only; no event-to-balance reconstruction happens here. */
export async function buildPayablesAgeing(
  db: any, load_id: string, rows: PayablesAgeRow[], controls: PayablesAgeControl[],
  options: { settings: PayablesAgeingSettings; as_of: string; currencyDecimals: Record<string, number> },
): Promise<PayablesAgePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
  if (!Array.isArray(rows) || !Array.isArray(controls) || !controls.length) {
    throw new Error('Payables ageing requires rows and explicit source controls');
  }
  if (options?.settings?.age_basis !== 'posting_date') {
    throw new Error('Finance decision 0.9 must explicitly set age_basis to posting_date');
  }

  const controlByKey = new Map<string, PayablesAgeControl>();
  let controlledRows = 0;
  for (const control of controls) {
    if (!control || !/^[A-Z0-9]{1,4}$/.test(control.company_code) || !BASES.has(control.basis) ||
      !/^[A-Z]{3}$/.test(control.currency) || ![control.source_rows, control.open_rows, control.cleared_rows].every(Number.isSafeInteger) ||
      control.as_of !== options.as_of ||
      control.source_rows < 0 || control.open_rows < 0 || control.cleared_rows < 0 ||
      control.open_rows + control.cleared_rows !== control.source_rows) throw new Error('Invalid Payables ageing source control');
    const key = marker(control.company_code, control.basis, control.currency);
    if (controlByKey.has(key)) throw new Error('Payables ageing repeats a source control');
    controlByKey.set(key, control);
    controlledRows += control.source_rows;
  }
  if (controlledRows !== rows.length) {
    throw new Error('Payables ageing source controls do not cover the input');
  }

  const observed = new Map<string, { source_rows: number; open_rows: number; cleared_rows: number }>();
  for (const row of rows) {
    const key = marker(row.company_code, row.basis, row.currency);
    if (!controlByKey.has(key)) throw new Error('Payables ageing row lacks a matching source control');
    const count = observed.get(key) ?? { source_rows: 0, open_rows: 0, cleared_rows: 0 };
    count.source_rows += 1;
    if (row.item_state === 'OPEN') count.open_rows += 1;
    else if (row.item_state === 'CLEARED') count.cleared_rows += 1;
    observed.set(key, count);
  }
  for (const [key, control] of controlByKey) {
    const count = observed.get(key) ?? { source_rows: 0, open_rows: 0, cleared_rows: 0 };
    if (JSON.stringify(count) !== JSON.stringify({ source_rows: control.source_rows, open_rows: control.open_rows, cleared_rows: control.cleared_rows })) {
      throw new Error('Payables ageing row counts differ from independent source controls');
    }
  }

  let calculated: ReturnType<typeof calculatePayablesAgeing>;
  try {
    calculated = calculatePayablesAgeing(rows, options);
  } catch {
    // Calculator diagnostics may name FI row keys. Keep those keys in memory and out of logs/errors.
    throw new Error('Payables ageing rejected the supplied synthetic as-of position');
  }
  const eligible = new Map<string, number>();
  const groups: PayablesAgeGroup[] = calculated.groups.map((group) => {
    const key = marker(group.company_code, group.basis, group.currency);
    if (!controlByKey.has(key)) throw new Error('Payables ageing group lacks source coverage');
    eligible.set(key, (eligible.get(key) ?? 0) + group.line_count);
    return {
      company_code: group.company_code, basis: group.basis, currency: group.currency,
      bucket: group.bucket, age_basis: calculated.age_basis, as_of: calculated.as_of,
      total_text: group.total, line_count: group.line_count,
    };
  });
  const coverage: PayablesAgeCoverage[] = [...controlByKey].map(([key, control]) => {
    const eligible_rows = eligible.get(key) ?? 0;
    if (eligible_rows > control.open_rows) throw new Error('Payables ageing eligible count exceeds open source rows');
    return {
      company_code: control.company_code, basis: control.basis, currency: control.currency,
      source_rows: control.source_rows, open_rows: control.open_rows, cleared_rows: control.cleared_rows,
      age_basis: calculated.age_basis, as_of: calculated.as_of,
      eligible_rows, zero_open_rows: control.open_rows - eligible_rows,
    };
  });
  const publication = { groups, coverage };
  const eur = await payablesAgeingEur(db, load_id, calculated.as_of, calculated.age_basis, rows, calculated.groups);
  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [existing] = await tx.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
    if (existing) throw new Error('Payables ageing load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.PayablesAgeGroups').entries(groups.map((row) => ({ ...row, load_id }))));
    await tx.run(INSERT.into('jod.core.PayablesAgeCoverage').entries(coverage.map((row) => ({ ...row, load_id }))));
    await insertPayablesAgeingEur(tx, eur);
  });
  return publication;
}
