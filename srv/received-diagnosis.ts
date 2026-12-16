// Received receipt key-diff engine (docs/blank-source-values.md §11.1 #2, §11.2 F3, §12 D3): a pure comparison of
// the receipt keys the app built against the receipt keys the control side expects, per control group. It changes
// no build behaviour and is not wired in yet: the F2-stacked wiring commit records its output through F2's
// RunProblem writer outside the build transaction. Synthetic fixtures only until that wiring runs on a reload.
//
// Group key (what "per group" means): company_code / period / basis / currency. Evidence:
// - srv/core-received.ts:130-142 `receivedTotals` builds exactly this key at :136
//   (`[row.company_code, period, basis, currency].join('\0')`), with period at :135 as
//   `String(row.posting_date).slice(0, 7)` (YYYY-MM) and the two basis rows at :132-134 -- DOCUMENT with
//   currency_document, LOCAL with currency_local. So every receipt row belongs to two groups, one per basis.
// - The control side expects the same shape: load/controls.ts:21 PERIOD_SHAPE and :25 `received: PERIOD_SHAPE`;
//   srv/publish.ts:29 joins the same four fields for its group names.
// Receipt key (which receipt a row is): company_code / document_key / line_key / year_key / receipt_key /
// receipt_line / account_assignment -- every `key` field of jod.core.ReceivedEvents except load_id (the load
// scope). Evidence: db/core-received.cds:4-11 and srv/core-received.ts:120-122, where document_key is the PO
// (EBELN), line_key the PO line (EBELP), year_key GJAHR, receipt_key BELNR, receipt_line BUZEI and
// account_assignment ZEKKN (all required at srv/core-received.ts:80-97). posting_date is NOT part of the
// receipt key: it only decides the period group. Amounts and currencies are not part of the key either: the
// currency fields decide the group currency for their basis. db/mart-received.cds:13-20 carries the same tuple.
//
// Duplicate handling, matching current code: `receivedTotals` counts every row (`found.lines += 1` at
// srv/core-received.ts:138) and never dedupes, so this diff counts rows with duplicates in appLines /
// controlLines while onlyInApp / onlyInControl list each distinct key once; the excess is reported as
// duplicateAppLines / duplicateControlLines. (The ReceivedEvents primary key at db/core-received.cds:4-11 would
// refuse a second identical app row on INSERT at srv/core-received.ts:125, so app duplicates can only reach
// this pure function pre-insert or from a control-side list; they are reported, never silently collapsed.)

export interface ReceivedReceiptRow {
  company_code: string;
  document_key: string;
  line_key: string;
  year_key: string;
  receipt_key: string;
  receipt_line: string;
  account_assignment: string;
  posting_date: string; // YYYY-MM-DD, as built at srv/core-received.ts:122; the period is its first 7 characters
  currency_document: string;
  currency_local: string;
  amount_document?: string;
  amount_local?: string;
}

/** Control-side receipt rows use the same field names and shapes as the app rows (jod.core.ReceivedEvents). */
export type ReceivedControlReceiptRow = ReceivedReceiptRow;

export interface ReceiptKey {
  company_code: string;
  document_key: string;
  line_key: string;
  year_key: string;
  receipt_key: string;
  receipt_line: string;
  account_assignment: string;
}

export interface ReceivedGroupKey {
  company_code: string;
  period: string;
  basis: string;
  currency: string;
}

export interface ReceivedGroupDiff {
  group: ReceivedGroupKey;
  onlyInApp: ReceiptKey[];
  onlyInControl: ReceiptKey[];
  appLines: number; // rows, duplicates counted, as in receivedTotals.lines
  controlLines: number;
  appKeys: number; // distinct receipt keys
  controlKeys: number;
  commonKeys: number; // distinct receipt keys present on both sides in this group
  duplicateAppLines: number; // appLines - appKeys
  duplicateControlLines: number; // controlLines - controlKeys
}

/**
 * One RunProblem-shaped record per differing receipt key. F2's RunProblem adopts this record shape verbatim
 * (its ProblemRecord fields: company_code, table_name, field_name, document, item, value, amount_document,
 * currency_document, count, outcome), so the stacked wiring passes these records to
 * `new RunProblem('control_mismatch', records, 'LIST')` without reshaping them; `code` here only names the
 * problem the records belong to, for readers of this unwired module.
 */
export interface ReceivedDiagnosisRecord {
  code: 'control_mismatch';
  outcome: 'LIST';
  company_code: string;
  table_name: string;
  field_name: string;
  document: string;
  item: string;
  value: string;
  amount_document?: string;
  currency_document?: string;
  count: number;
}

const RECEIPT_FIELDS: (keyof ReceiptKey)[] = [
  'company_code', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment',
];

const receiptKeyOf = (row: ReceivedReceiptRow): ReceiptKey => ({
  company_code: String(row.company_code),
  document_key: String(row.document_key),
  line_key: String(row.line_key),
  year_key: String(row.year_key),
  receipt_key: String(row.receipt_key),
  receipt_line: String(row.receipt_line),
  account_assignment: String(row.account_assignment),
});

const keyId = (key: ReceiptKey): string => RECEIPT_FIELDS.map((field) => key[field]).join('\0');

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const compareKeys = (a: ReceiptKey, b: ReceiptKey): number => {
  for (const field of RECEIPT_FIELDS) {
    const order = compareText(a[field], b[field]);
    if (order) return order;
  }
  return 0;
};

const compareGroups = (a: ReceivedGroupKey, b: ReceivedGroupKey): number =>
  compareText(a.company_code, b.company_code) || compareText(a.period, b.period)
  || compareText(a.basis, b.basis) || compareText(a.currency, b.currency);

interface GroupAccumulator {
  group: ReceivedGroupKey;
  app: Map<string, ReceiptKey>;
  control: Map<string, ReceiptKey>;
  appLines: number;
  controlLines: number;
}

/** The groups a receipt row counts in: DOCUMENT/currency_document and LOCAL/currency_local, period from posting_date. */
function groupsOf(row: ReceivedReceiptRow): ReceivedGroupKey[] {
  const period = String(row.posting_date).slice(0, 7);
  return [
    { company_code: String(row.company_code), period, basis: 'DOCUMENT', currency: String(row.currency_document) },
    { company_code: String(row.company_code), period, basis: 'LOCAL', currency: String(row.currency_local) },
  ];
}

/**
 * Diffs app receipts against control receipts per group (see the header for the key definitions). Returns only
 * the groups that differ -- a key on one side only, or different row counts (including a duplicate-only
 * difference) -- sorted by group, with each side's keys sorted. Identical inputs return [].
 */
export function diffReceivedReceipts(
  appRows: readonly ReceivedReceiptRow[],
  controlRows: readonly ReceivedControlReceiptRow[],
): ReceivedGroupDiff[] {
  const groups = new Map<string, GroupAccumulator>();
  const add = (row: ReceivedReceiptRow, side: 'app' | 'control'): void => {
    const key = receiptKeyOf(row);
    const id = keyId(key);
    for (const group of groupsOf(row)) {
      const groupId = [group.company_code, group.period, group.basis, group.currency].join('\0');
      const found = groups.get(groupId) ?? {
        group, app: new Map<string, ReceiptKey>(), control: new Map<string, ReceiptKey>(), appLines: 0, controlLines: 0,
      };
      groups.set(groupId, found);
      found[side].set(id, key);
      if (side === 'app') found.appLines += 1; else found.controlLines += 1;
    }
  };
  for (const row of appRows) add(row, 'app');
  for (const row of controlRows) add(row, 'control');

  const diffs: ReceivedGroupDiff[] = [];
  for (const found of groups.values()) {
    const onlyInApp = [...found.app.values()].filter((key) => !found.control.has(keyId(key))).sort(compareKeys);
    const onlyInControl = [...found.control.values()].filter((key) => !found.app.has(keyId(key))).sort(compareKeys);
    if (!onlyInApp.length && !onlyInControl.length && found.appLines === found.controlLines) continue;
    const commonKeys = [...found.app.keys()].filter((id) => found.control.has(id)).length;
    diffs.push({
      group: found.group,
      onlyInApp,
      onlyInControl,
      appLines: found.appLines,
      controlLines: found.controlLines,
      appKeys: found.app.size,
      controlKeys: found.control.size,
      commonKeys,
      duplicateAppLines: found.appLines - found.app.size,
      duplicateControlLines: found.controlLines - found.control.size,
    });
  }
  return diffs.sort((a, b) => compareGroups(a.group, b.group));
}

/**
 * Turns a diff into RunProblem-shaped records (code control_mismatch, outcome LIST): one record per differing
 * receipt key, app-only keys first per group. document is the PO (document_key/EBELN) and item the PO line
 * (line_key/EBELP); table/field name the SAP receipt source (EKBE/BELNR, read as VGABE=1 history at
 * srv/core-received.ts:70-75 and mapped at :95,121). `value` carries the side, the group and every receipt-key
 * field pipe-separated, so the exact key survives even though a record has only document and item columns.
 */
export function formatReceivedDiagnosis(diff: readonly ReceivedGroupDiff[]): ReceivedDiagnosisRecord[] {
  const records: ReceivedDiagnosisRecord[] = [];
  const record = (side: 'only_in_app' | 'only_in_control', group: ReceivedGroupKey, key: ReceiptKey): void => {
    records.push({
      code: 'control_mismatch',
      outcome: 'LIST',
      company_code: key.company_code,
      table_name: 'EKBE',
      field_name: 'BELNR',
      document: key.document_key,
      item: key.line_key,
      value: [side, group.period, group.basis, group.currency,
        ...RECEIPT_FIELDS.map((field) => key[field])].join('|'),
      count: 1,
    });
  };
  for (const groupDiff of diff) {
    for (const key of groupDiff.onlyInApp) record('only_in_app', groupDiff.group, key);
    for (const key of groupDiff.onlyInControl) record('only_in_control', groupDiff.group, key);
  }
  return records;
}
