import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { stageEurLines } from './eur-stage.ts';
import { COLUMN, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { money } from './summary.ts';
import { parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { AllocationPublication } from './core-allocation.ts';
import { ACCOUNT_ASSIGNMENT_FIELDS } from './measures/allocation.ts';

export function rowsMatch(actual: any[], expected: any[], numbers: string[] = [], amounts: string[] = []): boolean {
  const normalize = (rows: any[]) => rows.map((row) => {
    const { load_id: _load, ...fields } = row;
    const normalized: Record<string, any> = {};
    for (const key of Object.keys(fields).sort()) {
      const value = fields[key];
      normalized[key] = amounts.includes(key)
        ? toFixedDecimal(parseDecimal(String(value)), 9)
        : numbers.includes(key) ? Number(value) : value;
    }
    return normalized;
  }).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  const left = normalize(actual);
  const right = normalize(expected);
  if (left.length !== right.length) return false;
  return left.every((row, index) => {
    const other = right[index] ?? {};
    return [...new Set([...Object.keys(row), ...Object.keys(other)])].every((key) => amounts.includes(key)
      ? sameAmount(String(row[key]), String(other[key])) : row[key] === other[key]);
  });
}

function totals(rows: any[]): ControlTotal[] {
  const groups = new Map<string, { company_code: string; period: string; basis: 'DOCUMENT'|'LOCAL'; currency: string; lines: number; keys: Set<string> }>();
  for (const row of rows) {
    const key = JSON.stringify([row.company_code, row.basis, row.currency]);
    const found = groups.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, keys: new Set<string>() };
    found.keys.add(JSON.stringify([row.document_key, row.line_key, row.basis]));
    groups.set(key, found);
  }
  return [...groups.values()].map(({ keys, ...row }) => ({ ...row, lines: keys.size, total: '0' }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

const markers = (controls: ControlTotal[]): ControlTotal[] => controls.map((row) => ({ ...row, total: '0' }));

// The calculated fields of a share. The EUR columns beside them have their own checks.
const SHARE_COLUMNS = ['load_id', 'company_code', 'document_key', 'line_key', 'basis', 'account_line', 'category', 'currency',
  'cost_center', 'wbs_element', 'gl_account', ...ACCOUNT_ASSIGNMENT_FIELDS, 'amount'];

// The stored shares and groups in EUR against the lines that were converted: the shares of a line add up to it, and a
// group is the sum of its shares, with the count of its lines that have no rate.
async function eurShareFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const columns = RATE_TYPES.flatMap((type) => [
    { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
    { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
  ]);
  const shares = SELECT.from('jod.core.AllocationLines').where({ load_id, basis: 'LOCAL' });
  const lineId = (row: any) => JSON.stringify([row.company_code, row.document_key, row.line_key]);
  const groupId = (row: any) => JSON.stringify([row.company_code, row.category]);
  const byLine = new Map<string, any>((await db.run(shares.clone().columns('company_code', 'document_key', 'line_key', ...columns)
    .groupBy('company_code', 'document_key', 'line_key'))).map((row: any) => [lineId(row), row]));
  const byGroup = new Map<string, any>((await db.run(shares.clone().columns('company_code', 'category', ...columns)
    .groupBy('company_code', 'category'))).map((row: any) => [groupId(row), row]));
  const lines = await db.run(SELECT.from('jod.core.AllocationEurLines').where({ load_id }));
  const groups = await db.run(SELECT.from('jod.core.AllocationGroupsEur').where({ load_id }));
  const amount = (value: unknown) => (value === null || value === undefined ? null
    : typeof value === 'number' ? value.toFixed(6) : String(value));
  const differs = (a: string | null, b: string | null) => (a === null || b === null ? a !== b : !sameAmount(a, b));
  return RATE_TYPES.flatMap((rate_type) => {
    const wrong = new Set<string>();
    const without = new Map<string, number>();
    for (const line of lines) {
      if (line[COLUMN[rate_type]] === null) without.set(groupId(line), (without.get(groupId(line)) ?? 0) + 1);
      if (differs(amount(byLine.get(lineId(line))?.[`sum_${rate_type}`]), amount(line[COLUMN[rate_type]]))) wrong.add(line.company_code);
    }
    const stored = groups.filter((group: any) => group.rate_type === rate_type);
    if (stored.length !== byGroup.size) wrong.add('');
    for (const group of stored) {
      const sum = byGroup.get(groupId(group));
      if (differs(amount(sum?.[`sum_${rate_type}`]), amount(group.amount))
        || Number(group.lines_without_rate) !== (without.get(groupId(group)) ?? 0)) wrong.add(group.company_code);
    }
    return [...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code }));
  });
}

export const stageAllocationEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'allocation', version, load_id, table: 'jod.core.AllocationEurLines',
    local: 'amount_local', document: 'amount_document', also: () => eurShareFailures(db, load_id) });

export async function stageAllocation(db: any, load_id: string, expected: AllocationPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  // Shared ControlTotals hold six decimal places; allocation permits nine. Use its count groups as markers,
  // while exact nine-place amounts and per-group reconciliation are verified in Allocation CORE below.
  const staged = await stageMeasure(db, 'allocation', load_id, markers(expected.source_totals), async () => {
    const [coverage, groups, lines] = await Promise.all([
      db.run(SELECT.from('jod.core.AllocationCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.AllocationGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.AllocationLines').where({ load_id }).columns(...SHARE_COLUMNS)),
    ]);
    if (!rowsMatch(coverage, expected.coverage, ['source_line_count', 'account_row_count'])) {
      throw new Error('Allocation CORE coverage differs from the source controls');
    }
    if (!rowsMatch(groups, expected.groups, ['source_line_count', 'allocated_share_count', 'unassigned_line_count'],
      ['source_total', 'allocated_total'])) throw new Error('Allocation CORE groups differ from the calculated results');
    if (!rowsMatch(lines, expected.lines, [], ['amount'])) throw new Error('Allocation CORE shares differ from the calculated results');
    return totals(lines);
  });
  await stageAllocationEur(db, staged.version, load_id);
  return staged;
}

export const publishAllocation = (db: any, version: number): Promise<void> => publishMeasure(db, 'allocation', version);
export const rollbackAllocation = (db: any): Promise<number> => rollbackMeasure(db, 'allocation');
