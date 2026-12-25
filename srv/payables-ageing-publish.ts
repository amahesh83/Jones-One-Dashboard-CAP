import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { stagePayablesAgeingEur } from './payables-ageing-eur.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PayablesAgePublication } from './core-payables-ageing.ts';

const MEASURE = 'payables-ageing';
const GROUP_FIELDS = ['company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'] as const;
const COVERAGE_FIELDS = ['company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows',
  'cleared_rows', 'eligible_rows', 'zero_open_rows'] as const;
const markers = (coverage: PayablesAgePublication['coverage']): ControlTotal[] => coverage.map((row) => ({
  company_code: row.company_code, period: 'ALL', basis: row.basis, currency: row.currency,
  lines: row.source_rows, total: '0',
}));
const canonical = (rows: any[], fields: readonly string[]) => rows
  .map((row) => JSON.stringify(fields.map((field) => row[field]))).sort();
const sameRows = (left: any[], right: any[], fields: readonly string[]) => left.length === right.length &&
  canonical(left, fields).join('\n') === canonical(right, fields).join('\n');

export async function stagePayablesAgeing(db: any, load_id: string, expected: PayablesAgePublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const staged = await stageMeasure(db, MEASURE, load_id, markers(expected.coverage), async (load) => {
    if (load.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
    const [groups, coverage] = await Promise.all([
      db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id })),
    ]);
    const storedGroups = groups.map((row: Record<string, unknown>) => Object.fromEntries(GROUP_FIELDS.map((field) => [field, row[field]])));
    const storedCoverage = coverage.map((row: Record<string, unknown>) => Object.fromEntries(COVERAGE_FIELDS.map((field) => [field, row[field]])));
    if (!sameRows(storedGroups, expected.groups, GROUP_FIELDS) || !sameRows(storedCoverage, expected.coverage, COVERAGE_FIELDS)) {
      throw new Error('Payables ageing CORE differs from synthetic fixture controls');
    }
    return markers(storedCoverage as PayablesAgePublication['coverage']);
  });
  await stagePayablesAgeingEur(db, staged.version, load_id);
  return staged;
}

export async function stagePayablesAgeingFromSource(db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  if (!Array.isArray(expected)) throw new Error('Payables Ageing control totals must be a list');
  const expectedRows = expected.map((row) => ({ ...row, period: row.period === undefined ? 'ALL' : row.period }));
  const staged = await stageMeasure(db, MEASURE, load_id, expectedRows, async () => {
    const [groups, coverage] = await Promise.all([
      db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id })),
    ]);
    if (!groups.length && !coverage.length) {
      if (!expectedRows.length) return [];
      const allZero = expectedRows.every((row) => {
        if (typeof row.lines !== 'number' || row.lines !== 0) return false;
        try {
          return parseDecimal(String(row.total)).coefficient === 0n;
        } catch {
          return false;
        }
      });
      if (!allZero) throw new Error('Payables Ageing CORE is empty while source control totals are present');
      return expectedRows.map((row) => ({
        company_code: String(row.company_code), period: 'ALL', basis: row.basis, currency: String(row.currency),
        lines: 0, total: '0.000000',
      }));
    }
    const coverageByKey = new Map<string, any>();
    for (const row of coverage) {
      const key = [String(row.company_code), String(row.basis), String(row.currency)].join('\0');
      if (coverageByKey.has(key)) throw new Error('Payables Ageing CORE repeats a coverage group');
      coverageByKey.set(key, row);
    }
    const totalsByKey = new Map<string, ReturnType<typeof parseDecimal>>();
    for (const row of groups) {
      const key = [String(row.company_code), String(row.basis), String(row.currency)].join('\0');
      if (!coverageByKey.has(key)) throw new Error('Payables Ageing group has no matching coverage row');
      if (row.total_text === null || row.total_text === undefined || String(row.total_text).trim() === '') {
        throw new Error('Payables Ageing group total is missing');
      }
      let value: ReturnType<typeof parseDecimal>;
      try {
        value = parseDecimal(String(row.total_text));
      } catch {
        throw new Error('Payables Ageing group total is invalid');
      }
      totalsByKey.set(key, addDecimal(totalsByKey.get(key) ?? parseDecimal('0'), value));
    }
    const actual: ControlTotal[] = [];
    for (const [key, row] of coverageByKey) {
      const lines = Number(row.open_rows);
      if (!Number.isSafeInteger(lines) || lines < 0) throw new Error('Payables Ageing coverage open row count is invalid');
      const total = totalsByKey.get(key) ?? parseDecimal('0');
      actual.push({
        company_code: String(row.company_code), period: 'ALL', basis: row.basis, currency: String(row.currency),
        lines, total: toFixedDecimal(total, 6),
      });
    }
    // An explicitly controlled zero group matches an absent CORE group; a non-zero expected group
    // still differs from the zero actual row and fails the check.
    const actualKeys = new Set(actual.map((row) => [row.company_code, row.basis, row.currency].join('\0')));
    const expectedKeys = new Set<string>();
    for (const row of expectedRows) {
      const key = [String(row.company_code), String(row.basis), String(row.currency)].join('\0');
      if (expectedKeys.has(key) || actualKeys.has(key)) continue;
      expectedKeys.add(key);
      actual.push({
        company_code: String(row.company_code), period: 'ALL', basis: row.basis, currency: String(row.currency),
        lines: 0, total: '0.000000',
      });
    }
    return actual.sort((left, right) => [left.company_code, left.basis, left.currency].join('\0')
      .localeCompare([right.company_code, right.basis, right.currency].join('\0')));
  }, { mode: 'all' });
  await stagePayablesAgeingEur(db, staged.version, load_id);
  return staged;
}

export const publishPayablesAgeing = (db: any, version: number): Promise<void> => publishMeasure(db, 'payables-ageing', version);
export const rollbackPayablesAgeing = (db: any): Promise<number> => rollbackMeasure(db, MEASURE);
