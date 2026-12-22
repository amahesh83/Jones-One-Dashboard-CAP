import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { AllocationPublication } from './core-allocation.ts';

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

export function stageAllocation(db: any, load_id: string, expected: AllocationPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  // Shared ControlTotals hold six decimal places; allocation permits nine. Use its count groups as markers,
  // while exact nine-place amounts and per-group reconciliation are verified in Allocation CORE below.
  return stageMeasure(db, 'allocation', load_id, markers(expected.source_totals), async () => {
    const [coverage, groups, lines] = await Promise.all([
      db.run(SELECT.from('jod.core.AllocationCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.AllocationGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.AllocationLines').where({ load_id })),
    ]);
    if (!rowsMatch(coverage, expected.coverage, ['source_line_count', 'account_row_count'])) {
      throw new Error('Allocation CORE coverage differs from the source controls');
    }
    if (!rowsMatch(groups, expected.groups, ['source_line_count', 'allocated_share_count', 'unassigned_line_count'],
      ['source_total', 'allocated_total'])) throw new Error('Allocation CORE groups differ from the calculated results');
    if (!rowsMatch(lines, expected.lines, [], ['amount'])) throw new Error('Allocation CORE shares differ from the calculated results');
    return totals(lines);
  });
}

export const publishAllocation = (db: any, version: number): Promise<void> => publishMeasure(db, 'allocation', version);
export const rollbackAllocation = (db: any): Promise<number> => rollbackMeasure(db, 'allocation');
