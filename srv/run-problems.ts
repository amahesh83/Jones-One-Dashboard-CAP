// Run diagnostics (docs/blank-source-values.md §10 items 1-2, §11.1 #4, §12): one catalogue code per data
// problem, with a plain-English sentence, who fixes it and how. Builds throw `RunProblem` in later slices
// (F4-F7); F2 only wires the run boundary in load/run-now.ts, so no measure outcome changes yet. A thrown
// RunProblem is persisted to jod.load.RunProblems in its own transaction after any build transaction has
// rolled back, so a failed build still leaves its records. Records are stored complete (§12): every record
// handed to the writer is written; the 1,000-row cap in §10 applies only to STOP offender lists a caller
// chooses to build. The catalogue is the single source for the sentence a screen will show in F8.
import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';

export type Outcome = 'STOP' | 'LIST' | 'BUCKET';
export type Step = 'load' | 'build' | 'stage' | 'publish';
export type ProblemOwner = 'SAP data' | 'Configuration' | 'The app';

export interface ProblemDef {
  code: string;
  plain: string; // what happened, in plain English
  fix: string; // how to fix it
  owner: ProblemOwner; // who fixes it
}

export const PROBLEM_CATALOGUE: Record<string, ProblemDef> = {
  blank_po_currency: {
    code: 'blank_po_currency',
    plain: 'A purchase order has no currency, so it cannot be valued in any currency.',
    fix: 'In SAP (ME23N), set the PO currency, or confirm the PO is a test document and leave it listed.',
    owner: 'SAP data',
  },
  blank_document_currency: {
    code: 'blank_document_currency',
    plain: 'A document line has no currency, so it cannot be valued in any currency.',
    fix: 'In SAP, set the document currency, or confirm the document is a test document. The company currency is never used as a stand-in.',
    owner: 'SAP data',
  },
  blank_mandatory_date: {
    code: 'blank_mandatory_date',
    plain: 'A required date is blank, so the row belongs to no period (period unknown).',
    fix: 'In SAP, set the missing date on the document, or confirm it is a test document.',
    owner: 'SAP data',
  },
  blank_document_type: {
    code: 'blank_document_type',
    plain: 'A document has no document type, so its rows cannot be classified.',
    fix: 'In SAP, set the document type on the document (BKPF-BLART), or confirm it is a test document.',
    owner: 'SAP data',
  },
  blank_local_currency: {
    code: 'blank_local_currency',
    plain: 'A document line has no local currency, so its company-currency amount cannot be trusted.',
    fix: 'In SAP, set the local currency on the document, or confirm it is a test document. The document currency is never used as a stand-in.',
    owner: 'SAP data',
  },
  missing_document: {
    code: 'missing_document',
    plain: 'A down-payment segment refers to a document that is not in the loaded data.',
    fix: 'Check whether the document falls outside the load window and reload including it, or fix the document reference in SAP.',
    owner: 'Configuration',
  },
  chain_outside_scope: {
    code: 'chain_outside_scope',
    plain: 'A down-payment segment belongs to a chain that is outside the selected vendor scope.',
    fix: 'No action if the chain is a customer or non-subcontract chain; otherwise check the chain type and vendor in SAP.',
    owner: 'SAP data',
  },
  status_2_excluded: {
    code: 'status_2_excluded',
    plain: 'A down-payment document has status 2 (parked), so it is never counted.',
    fix: 'No action for parked documents. Post the document in SAP if it should count.',
    owner: 'SAP data',
  },
  no_counting_rule: {
    code: 'no_counting_rule',
    plain: 'A down-payment document has a status with no counting rule.',
    fix: 'Check the document status in SAP; the app counts only statuses 1, 3 and 4.',
    owner: 'SAP data',
  },
  segment_rule_excluded: {
    code: 'segment_rule_excluded',
    plain: 'A down-payment segment has a posting key or indicator that no measure counts.',
    fix: 'Check the segment in SAP; if it is a new business case, its rule must be added to the app.',
    owner: 'The app',
  },
  identity_break: {
    code: 'identity_break',
    plain: 'A down-payment chain does not balance (certified is not awaiting release plus released), so it is zeroed and its segments are listed.',
    fix: 'Check the chain in SAP: a reversal, a missing release or an indicator error. The chain is held at zero until it balances.',
    owner: 'SAP data',
  },
  no_po_rate: {
    code: 'no_po_rate',
    plain: 'A purchase order has no usable exchange rate and cannot be converted to the company currency.',
    fix: 'Check the PO exchange rate and the TCURF exchange rates for its date in SAP. A rate of 1.0 is never assumed.',
    owner: 'SAP data',
  },
  history_currency_mismatch: {
    code: 'history_currency_mismatch',
    plain: 'PO history is in a different currency than the purchase order or the company, so the line cannot be reconciled.',
    fix: 'Check the PO and its history currencies in SAP; correct the document that has the wrong currency.',
    owner: 'SAP data',
  },
  blank_amount_text: {
    code: 'blank_amount_text',
    plain: 'An amount is blank in the loaded data, so the row cannot be trusted or valued.',
    fix: 'SAP stores amounts as numbers, so the extract dropped this amount. Reload the table and check the load log; a blank is never treated as zero.',
    owner: 'Configuration',
  },
  reference_table_incomplete: {
    code: 'reference_table_incomplete',
    plain: 'A reference table needed for conversion is missing or incomplete in this load.',
    fix: 'Reload the reference table (for example TCURX) and check its load log row shows a complete, successful load before building again.',
    owner: 'Configuration',
  },
  control_mismatch: {
    code: 'control_mismatch',
    plain: 'The built totals do not match the source control totals for a group.',
    fix: 'Compare the named groups with the source totals; the affected measure is held and the last published result stays live while you investigate.',
    owner: 'The app',
  },
  orphan_item: {
    code: 'orphan_item',
    plain: 'A line refers to a header that is not in the loaded data.',
    fix: 'Check whether the header falls outside the load window and reload including it, or fix the header reference in SAP when the documents are in the same period.',
    owner: 'Configuration',
  },
  duplicate_row_key: {
    code: 'duplicate_row_key',
    plain: 'The same row key was loaded more than once.',
    fix: 'Check for overlapping load slices, or a document present in two states (open and cleared) in SAP; reload so each key is loaded once.',
    owner: 'Configuration',
  },
  company_currency_missing: {
    code: 'company_currency_missing',
    plain: 'A company in the data has no currency in T001, so its amounts cannot be converted.',
    fix: 'Configuration: add the company and its currency to T001 in SAP, then reload and build again.',
    owner: 'Configuration',
  },
  unknown_category: {
    code: 'unknown_category',
    plain: 'A purchase order has a document category the measure does not know, so its lines are listed, not counted.',
    fix: 'In SAP (ME23N), check the PO document category (BSTYP). The line stays listed until the category is one the measure selects.',
    owner: 'SAP data',
  },
  negative_net: {
    code: 'negative_net',
    plain: 'A purchase order line has a negative net value, so it is listed instead of being counted as a normal line.',
    fix: 'Check the PO line net value in SAP; a return or credit line is expected to be negative. The line stays listed, never guessed.',
    owner: 'SAP data',
  },
  malformed_value: {
    code: 'malformed_value',
    plain: 'A value is missing, or is present but not in the expected format.',
    fix: 'Correct the value in SAP, or fix the extract if SAP holds a valid value.',
    owner: 'SAP data',
  },
  unknown_code: {
    code: 'unknown_code',
    plain: 'A row carries a code the app does not know, so it cannot be classified.',
    fix: 'Check the code in SAP. If it is a new business case, its rule must be added to the app before the row can count.',
    owner: 'SAP data',
  },
  ambiguous_rate: {
    code: 'ambiguous_rate',
    plain: 'More than one exchange rate is valid for the same currency pair and date.',
    fix: 'Configuration: remove the duplicate TCURF rate so exactly one rate is valid on that date, then build again.',
    owner: 'Configuration',
  },
  zero_value_split: {
    code: 'zero_value_split',
    plain: 'A deleted purchase order line has one explicit zero account share beside positive shares, and its complete history proves there is no value to allocate.',
    fix: 'No value is moved; the line stays visible as a data-quality exception. Check the account assignment in SAP (ME23N) if the split needs correcting.',
    owner: 'SAP data',
  },
  zero_share_assignment: {
    code: 'zero_share_assignment',
    plain: 'An active purchase order line has an explicit zero account share beside positive shares; the zero row receives no value and the positive rows take the full amount.',
    fix: 'The line stays visible as a data-quality exception. Check the account assignment in SAP (ME23N) if the split needs correcting.',
    owner: 'SAP data',
  },
  unassigned_account_line: {
    code: 'unassigned_account_line',
    plain: 'A purchase order account line has a G/L account but no account-assignment object, so its share stays unassigned and listed.',
    fix: 'Check the account assignment in SAP (ME23N): set the cost centre, WBS element, asset, order or network, or confirm the line is intentionally unassigned.',
    owner: 'SAP data',
  },
  unclassified_fallback: {
    code: 'unclassified_fallback',
    plain: 'The build stopped with a problem that has no catalogue code yet.',
    fix: 'The app records the original message for investigation. Report it so a proper code, plain sentence and fix can be added.',
    owner: 'The app',
  },
};

export const PROBLEM_CODES = Object.keys(PROBLEM_CATALOGUE);

/** The catalogue entry for a code, or undefined. Own entries only, so an inherited name never qualifies. */
export const problemDef = (code: string): ProblemDef | undefined =>
  (Object.hasOwn(PROBLEM_CATALOGUE, code) ? PROBLEM_CATALOGUE[code] : undefined);

// One offending row (or a counted group of rows, with `count`). Field names match the stored columns.
export interface ProblemRecord {
  company_code?: string;
  table_name?: string;
  field_name?: string;
  document?: string;
  item?: string;
  value?: string;
  amount_document?: string; // decimal text
  currency_document?: string;
  count?: number;
  outcome?: Outcome; // overrides the problem outcome for this record
}

const OUTCOMES: Outcome[] = ['STOP', 'LIST', 'BUCKET'];
const STEPS: Step[] = ['load', 'build', 'stage', 'publish'];

/**
 * A data problem a build refuses or reports. `message` is the catalogue's plain sentence, so anything that
 * logs an error gets value-free text; the records carry the document-level detail and stay in the database.
 */
export class RunProblem extends Error {
  readonly code: string;
  readonly records: ProblemRecord[];
  readonly outcome: Outcome;
  readonly step: Step;

  constructor(code: string, records: ProblemRecord[] = [], outcome: Outcome = 'STOP', step: Step = 'build') {
    const def = problemDef(code);
    if (!def) throw new Error(`Unknown run problem code: ${code}`);
    if (!OUTCOMES.includes(outcome)) throw new Error(`Unknown run problem outcome: ${outcome}`);
    if (!STEPS.includes(step)) throw new Error(`Unknown run problem step: ${step}`);
    super(def.plain);
    this.name = 'RunProblem';
    this.code = code;
    this.records = [...records];
    this.outcome = outcome;
    this.step = step;
  }
}

/**
 * The value-free summary stored on the run (Runs.problem / RunMeasures.problem, §10 item 5): the code, how
 * many rows, and which companies. Never a document number or an amount.
 */
export function problemSummary(problem: RunProblem): string {
  const rows = problem.records.reduce((sum, record) => sum + (record.count ?? 1), 0);
  const companies = [...new Set(problem.records.map((r) => r.company_code).filter(Boolean))].sort();
  return `${problem.code}: ${rows} row(s)${companies.length ? ` in companies ${companies.join(', ')}` : ''}`.slice(0, 500);
}

const amountOrNull = (value: string | undefined): string | null => {
  if (value === undefined) return null;
  try {
    const parsed = parseDecimal(value);
    return toFixedDecimal(parsed, parsed.scale);
  } catch {
    return null; // not decimal text: the raw text belongs in `value`, not in a Decimal column
  }
};
const text = (value: string | undefined, length: number): string | null => (value === undefined ? null : value.slice(0, length));

/**
 * Writes every record of a problem to jod.load.RunProblems, in its own transaction (the caller passes the
 * db, never a build transaction, so the rows survive a build rollback, §11.1 #4). Writing the same batch
 * again for the same run, measure, code and step replaces the earlier rows instead of doubling them; a
 * different run (a rebuild) writes its own rows beside the first run's. No cap is applied here (§12): any
 * 1,000-row limit on STOP offender lists is the caller's choice when it builds the records.
 */
export async function persistRunProblems(db: any, run_id: string, measure: string, problem: RunProblem): Promise<number> {
  const { INSERT, DELETE, SELECT } = (cds as any).ql;
  return db.tx(async (tx: any) => {
    const existing: any[] = await tx.run(SELECT.from('jod.load.RunProblems').columns('seq').where({ run_id }));
    let seq = existing.reduce((max, row) => Math.max(max, Number(row.seq) || 0), 0) + 1;
    await tx.run(DELETE.from('jod.load.RunProblems').where({ run_id, measure: measure || null, code: problem.code, step: problem.step }));
    if (!problem.records.length) return 0;
    const created_at = new Date().toISOString();
    await tx.run(INSERT.into('jod.load.RunProblems').entries(problem.records.map((record) => ({
      run_id,
      seq: seq++,
      measure: measure || null,
      step: problem.step,
      code: problem.code,
      outcome: record.outcome ?? problem.outcome,
      company_code: text(record.company_code, 4),
      table_name: text(record.table_name, 30),
      field_name: text(record.field_name, 30),
      document: text(record.document, 40),
      item: text(record.item, 20),
      value: text(record.value, 500),
      amount_document: amountOrNull(record.amount_document),
      currency_document: text(record.currency_document, 3),
      count: record.count ?? 1,
      created_at,
    }))));
    return problem.records.length;
  });
}

/**
 * What the run boundary (load/run-now.ts) stores for a thrown error, and the problem text to keep.
 * A RunProblem keeps its records (own transaction) and its value-free summary. A bare Error is recorded
 * once under `unclassified_fallback` with its message, and the returned text is that message truncated
 * exactly as before, so build behaviour (failed measure, last-good stays live) is unchanged in F2.
 * A failure to write the diagnostics is logged and swallowed: it must never mask the original error or
 * change the run outcome.
 */
export async function recordBoundaryProblem(db: any, run_id: string, measure: string, step: Step, error: unknown): Promise<string> {
  const fallback = !(error instanceof RunProblem);
  const problem = fallback
    ? new RunProblem('unclassified_fallback', [{ value: (error instanceof Error ? error.message : String(error)).slice(0, 500) }], 'STOP', step)
    : error;
  try {
    await persistRunProblems(db, run_id, measure, problem);
  } catch (writeError) {
    (cds as any).log('run').warn(`Run problem ${problem.code} for ${measure} could not be recorded`, writeError);
  }
  return fallback ? (error instanceof Error ? error.message : String(error)).slice(0, 500) : problemSummary(problem);
}

/**
 * Aggregated DataNotes rows for jod.core.DataNotes (counts per load, measure and reason; §5 S2, §12),
 * following the `ledgerNotes` pattern: a pure function, inserted by the caller in its own transaction.
 * LIST and BUCKET only (a STOP is a RunProblems record, not a note). Amounts are summed per currency
 * when every row in the group carries one; an incomplete or unparsable amount leaves the total null
 * instead of guessing.
 */
export function dataNotes(load_id: string, measure: string, code: string, outcome: Exclude<Outcome, 'STOP'>, records: ProblemRecord[]): Record<string, unknown>[] {
  if (!problemDef(code)) throw new Error(`Unknown run problem code: ${code}`);
  interface Group { company_code: string; table_name: string; field_name: string; outcome: Outcome; currency_document: string; items: number; amount: Decimal | null; complete: boolean }
  const groups = new Map<string, Group>();
  for (const record of records) {
    const noteOutcome = record.outcome ?? outcome;
    if (noteOutcome === 'STOP') throw new Error('DataNotes hold LIST and BUCKET rows only, not STOP');
    const group: Group = {
      company_code: record.company_code ?? '', table_name: record.table_name ?? '', field_name: record.field_name ?? '',
      outcome: noteOutcome, currency_document: record.currency_document ?? '', items: record.count ?? 1,
      amount: null, complete: record.amount_document !== undefined,
    };
    const key = [group.company_code, group.table_name, group.field_name, group.outcome, group.currency_document].join('\0');
    const found = groups.get(key);
    if (!found) {
      groups.set(key, group);
      if (group.complete) {
        try { group.amount = parseDecimal(record.amount_document as string); } catch { group.complete = false; }
      }
      continue;
    }
    found.items += group.items;
    if (!group.complete || !found.complete) { found.complete = false; continue; }
    try { found.amount = found.amount === null ? parseDecimal(record.amount_document as string) : addDecimal(found.amount, parseDecimal(record.amount_document as string)); }
    catch { found.complete = false; found.amount = null; }
  }
  return [...groups.values()].map((g) => ({
    load_id, measure, company_code: g.company_code, table_name: g.table_name, field_name: g.field_name,
    reason: code, outcome: g.outcome, currency_document: g.currency_document, items: g.items,
    amount_document: g.complete && g.amount !== null ? toFixedDecimal(g.amount, g.amount.scale) : null,
  }));
}
