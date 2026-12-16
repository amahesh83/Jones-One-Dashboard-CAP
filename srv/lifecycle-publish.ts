import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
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

function matches(rows: any[], expected: any[]): boolean {
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  const actual = rows.map(({ load_id: _load, ...row }) => ({ ...row,
    line_count: Number(row.line_count), document_net: String(row.document_net) })).sort(sort);
  const wanted = expected.map((row) => ({ ...row })).sort(sort);
  return actual.length === wanted.length && actual.every((row, index) => {
    const other = wanted[index];
    const { document_net: amount, ...fields } = row;
    const { document_net: expectedAmount, ...expectedFields } = other;
    return JSON.stringify(fields) === JSON.stringify(expectedFields) && sameAmount(amount, expectedAmount);
  });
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
    const rows = await db.run(SELECT.from('jod.core.LifecycleStatusGroups').where({ load_id }));
    const downPayments = await db.run(SELECT.from('jod.core.LifecycleDownPayments').where({ load_id }));
    if (!matches(rows, expectedRows)) {
      throw new Error('Lifecycle status groups do not match the calculated result');
    }
    const expectedDownPayments = expected.down_payments.map((row) => ({ company_code: row.company_code, count: row.count }))
      .sort((a, b) => a.company_code.localeCompare(b.company_code));
    const actualDownPayments = downPayments.map((row: any) => ({ company_code: row.company_code, count: Number(row.count) }))
      .sort((a: any, b: any) => a.company_code.localeCompare(b.company_code));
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
