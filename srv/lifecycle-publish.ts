import cds from '@sap/cds';
import type { ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { LifecyclePublication } from './core-lifecycle.ts';
import type { LifecycleResult } from './measures/lifecycle.ts';

type LifecycleControl = Omit<ControlTotal, 'basis'> & { basis: string };

const key = (row: { company_code: string; period: string; basis: string; currency: string }) =>
  `${row.company_code}\0${row.period}\0${row.basis}\0${row.currency}`;

function expectedControls(result: LifecycleResult): LifecycleControl[] {
  // Source completeness is checked by calculateLifecycle; these zero-value controls record published coverage.
  const totals = new Map<string, LifecycleControl>();
  const add = (company: string, dimension: string, currency: string, count: number): void => {
    const row: LifecycleControl = { company_code: company, period: 'ALL', basis: dimension, currency, lines: count, total: '0' };
    const found = totals.get(key(row));
    if (found) found.lines += count;
    else totals.set(key(row), row);
  };
  for (const group of result.po_line_statuses) add(group.company_code, group.dimension, group.currency, group.line_count);
  for (const group of result.payment_statuses) add(group.company_code, 'PAYMENT', group.currency, group.invoice_count);
  // The shared version table also records companies with down-payment counts but no invoice-status rows.
  for (const group of result.down_payments) add(group.company_code, 'DOWNPAY', 'XXX', 1);
  return [...totals.values()] as unknown as ControlTotal[];
}

// The CORE read-back and the calculated result are the same rows in two shapes: a HANA driver may
// answer a column in upper case, an Integer as a string, a Decimal at the column's nine places,
// and a CHAR/NVARCHAR code with padding; field order says nothing. Canonicalize both sides the same
// way: keys in lower case (a case-colliding duplicate key is an invalid marker, never last-wins),
// counts as exact safe integers (invalid values keep a typed marker of their own, never 0 or null),
// amounts as normalized plain decimals at the CORE column's 9-place grid, codes trimmed, fields in
// a fixed order. Canonicalization never makes two different values compare equal.
const TEXT_FIELDS = new Set(['group_kind', 'company_code', 'category', 'dimension', 'status', 'currency']);

const invalid = (value: unknown): { invalid: string } => ({
  invalid: `${typeof value}:${value === undefined ? 'undefined' : String(value)}`,
});

function canonicalInteger(value: unknown): number | { invalid: string } {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : invalid(value);
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value) : invalid(value);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^[+-]?\d+$/.test(text)) {
      const parsed = Number(text);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return invalid(value);
}

function canonicalDecimal(value: unknown): string | { invalid: string } {
  let text: string;
  if (typeof value === 'number') {
    // The CORE column is Decimal(28, 9): a driver that hands back a JS number reached that grid.
    if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return invalid(value);
    text = value.toFixed(9);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else return invalid(value);
  if (text.length > 64 || !/^[+-]?\d+(?:\.\d+)?$/.test(text)) return invalid(value);
  const [, sign, whole, fraction = ''] = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text)!;
  let digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  if (/^0+$/.test(digits)) return '0';
  let scale = fraction.length;
  while (scale > 0 && digits.endsWith('0')) { digits = digits.slice(0, -1); scale -= 1; }
  const wholePart = digits.length > scale ? digits.slice(0, digits.length - scale) : '0';
  const fractionPart = scale > 0 ? digits.slice(digits.length - scale) : '';
  return `${sign === '-' ? '-' : ''}${wholePart}${fractionPart ? `.${fractionPart}` : ''}`;
}

export function canonicalLifecycleRow(row: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const collisions = new Map<string, unknown[]>();
  for (const [rawKey, value] of Object.entries(row ?? {})) {
    const key = rawKey.toLowerCase();
    if (key === 'load_id') continue;
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      const values = collisions.get(key) ?? [fields[key]];
      values.push(value);
      collisions.set(key, values);
    } else fields[key] = value;
  }
  const result: Record<string, unknown> = {};
  for (const key of [...new Set([...Object.keys(fields), ...collisions.keys()])].sort()) {
    if (collisions.has(key)) {
      result[key] = { collision: collisions.get(key)!.map(invalid) };
      continue;
    }
    const value = fields[key];
    if (key === 'line_count' || key === 'count') result[key] = canonicalInteger(value);
    else if (key === 'document_net') result[key] = canonicalDecimal(value);
    else if (TEXT_FIELDS.has(key) || typeof value === 'string') {
      result[key] = typeof value === 'string' ? value.trim() : invalid(value);
    } else result[key] = value;
  }
  return result;
}

export function lifecycleRowsMatch(rows: any[], expected: any[]): boolean {
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return JSON.stringify(rows.map(canonicalLifecycleRow).sort(sort)) ===
    JSON.stringify(expected.map(canonicalLifecycleRow).sort(sort));
}

export function stageLifecycle(db: any, load_id: string, expected: LifecyclePublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const expectedRows = [
    ...expected.po_line_statuses.map((group) => ({ group_kind: 'PO_LINE', company_code: group.company_code,
      category: group.category, dimension: group.dimension, status: group.status, currency: group.currency,
      line_count: group.line_count, document_net: group.document_net })),
    ...expected.payment_statuses.map((group) => ({ group_kind: 'PAYMENT', company_code: group.company_code,
      category: group.origin, dimension: 'PAYMENT', status: group.status, currency: group.currency,
      line_count: group.invoice_count, document_net: group.document_net })),
  ];
  return stageMeasure(db, 'lifecycle', load_id, expectedControls(expected) as unknown as ControlTotal[], async () => {
    const rows = (await db.run(SELECT.from('jod.core.LifecycleStatusGroups').where({ load_id }))).map(canonicalLifecycleRow);
    const downPayments = (await db.run(SELECT.from('jod.core.LifecycleDownPayments').where({ load_id }))).map(canonicalLifecycleRow);
    if (!lifecycleRowsMatch(rows, expectedRows)) {
      throw new Error('Lifecycle status groups do not match the calculated result');
    }
    const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    const expectedDownPayments = expected.down_payments
      .map((row) => canonicalLifecycleRow({ company_code: row.company_code, count: row.count })).sort(sort);
    const actualDownPayments = downPayments.slice().sort(sort);
    if (JSON.stringify(actualDownPayments) !== JSON.stringify(expectedDownPayments)) {
      throw new Error('Lifecycle down-payment counts do not match the calculated result');
    }
    const actualResult: LifecycleResult = {
      po_line_statuses: [], payment_statuses: [],
      down_payments: downPayments.map((row: any) => ({ company_code: row.company_code, count: row.count })),
    };
    const actual = expectedControls({ ...actualResult,
      po_line_statuses: rows.filter((row: any) => row.group_kind === 'PO_LINE').map((row: any) => ({
        company_code: row.company_code, category: row.category, dimension: row.dimension, status: row.status,
        currency: row.currency, line_count: row.line_count, document_net: String(row.document_net), row_keys: [],
      })),
      payment_statuses: rows.filter((row: any) => row.group_kind === 'PAYMENT').map((row: any) => ({
        company_code: row.company_code, origin: row.category, status: row.status, currency: row.currency,
        invoice_count: row.line_count, document_net: String(row.document_net),
      })),
    });
    return actual as unknown as ControlTotal[];
  }, { empty_explained: expected.empty_explained === true });
}

export const publishLifecycle = (db: any, version: number): Promise<void> => publishMeasure(db, 'lifecycle', version);
export const rollbackLifecycle = (db: any): Promise<number> => rollbackMeasure(db, 'lifecycle');
