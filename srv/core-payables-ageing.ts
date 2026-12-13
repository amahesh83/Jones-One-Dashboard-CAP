import cds from '@sap/cds';
import { calculatePayablesAgeing, type PayablesAgeRow, type PayablesAgeingSettings } from './measures/payablesAgeing.ts';

export const MAX_PAYABLES_AGE_ROWS = 100_000;
export const MAX_PAYABLES_AGE_CONTROLS = 5_000;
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

/** Accept already reconstructed synthetic positions only; no event-to-balance reconstruction happens here. */
export async function buildPayablesAgeing(
  db: any, load_id: string, rows: PayablesAgeRow[], controls: PayablesAgeControl[],
  options: { settings: PayablesAgeingSettings; as_of: string; currencyDecimals: Record<string, number> },
): Promise<PayablesAgePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
  if (!Array.isArray(rows) || rows.length > MAX_PAYABLES_AGE_ROWS || !Array.isArray(controls) ||
    !controls.length || controls.length > MAX_PAYABLES_AGE_CONTROLS) {
    throw new Error('Payables ageing requires bounded rows and explicit source controls');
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
  if (controlledRows !== rows.length || controlledRows > MAX_PAYABLES_AGE_ROWS) {
    throw new Error('Payables ageing source controls do not cover the bounded input');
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
  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [existing] = await tx.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
    if (existing) throw new Error('Payables ageing load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.PayablesAgeGroups').entries(groups.map((row) => ({ ...row, load_id }))));
    await tx.run(INSERT.into('jod.core.PayablesAgeCoverage').entries(coverage.map((row) => ({ ...row, load_id }))));
  });
  return publication;
}
