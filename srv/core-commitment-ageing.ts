import cds from '@sap/cds';
import { calculateCommitmentAgeing, type CommitmentAgeingOptions, type CommitmentAgeingResult } from './measures/commitmentAgeing.ts';

export interface CommitmentAgeingPublication {
  coverage: Array<{
    company_code: string; business_date: string; time_zone: string; metric_revision: string;
    max_lookback_days: number; categories: string; included_states: string;
    included_lines: number; lines_outside_window: number; lines_truncated: boolean;
  }>;
  groups: CommitmentAgeingResult['groups'];
  lines: CommitmentAgeingResult['lines'];
}

export async function buildCommitmentAgeing(
  db: any, load_id: string, rows: Parameters<typeof calculateCommitmentAgeing>[0], options: CommitmentAgeingOptions,
): Promise<CommitmentAgeingPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Commitment ageing currently accepts a synthetic canonical ledger only');
  if ('date_from' in options || 'date_to' in options) {
    throw new Error('Commitment ageing publication requires a full-period canonical ledger');
  }
  calculateCommitmentAgeing(rows, options);
  for (const company of options.companies) {
    if (!rows.some((row) => row.company_code === company) ||
        !options.controls.some((control) => control.company_code === company) ||
        !options.progress_controls.some((control) => control.company_code === company)) {
      throw new Error('Commitment ageing company requires canonical rows and 4.4 source controls');
    }
  }
  if (rows.some((row) => row.document_key.length > 10 || row.line_key.length > 5)) {
    throw new Error('Commitment ageing keys exceed CORE storage width');
  }
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const currencyPlaces = new Map(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  for (const company of options.companies) {
    if (!localCurrencies.has(company) || options.company_currencies[company] !== localCurrencies.get(company)) {
      throw new Error('Commitment ageing company currency does not match this load');
    }
  }
  const effectiveDecimals: Record<string, number> = {};
  for (const currency of new Set(rows.flatMap((row) => [row.currency_document, row.currency_local]))) {
    const raw = currencyPlaces.get(currency);
    const validRaw = raw === undefined || typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw));
    const actual = raw === undefined ? 2 : validRaw ? Number(raw) : Number.NaN;
    if (!Number.isInteger(actual) || actual < 0 || actual > 6 || options.currency_decimals[currency] !== actual) {
      throw new Error('Commitment ageing currency precision does not match this load');
    }
    effectiveDecimals[currency] = actual;
  }
  for (const row of rows) if (localCurrencies.get(row.company_code) !== row.currency_local ||
    options.company_currencies[row.company_code] !== row.currency_local) {
    throw new Error('Commitment ageing canonical company currency does not match this load');
  }

  const fullOptions = { ...options, currency_decimals: effectiveDecimals };
  const full = calculateCommitmentAgeing(rows, fullOptions);
  const perCompany = options.companies.map((company_code) => ({ company_code,
    result: calculateCommitmentAgeing(rows, { ...fullOptions, companies: [company_code] }) }));
  const included = perCompany.reduce((sum, item) => sum + item.result.included_lines, 0);
  const outside = perCompany.reduce((sum, item) => sum + item.result.lines_outside_window, 0);
  if (included !== full.included_lines || outside !== full.lines_outside_window) {
    throw new Error('Commitment ageing company counts do not reconcile to the selected population');
  }
  const result: CommitmentAgeingPublication = {
    coverage: perCompany.map(({ company_code, result: ageing }) => ({
      company_code, business_date: ageing.business_date, time_zone: ageing.time_zone,
      metric_revision: ageing.metric_revision, max_lookback_days: ageing.max_lookback_days,
      categories: JSON.stringify(options.settings.categories), included_states: JSON.stringify(options.settings.included_states),
      included_lines: ageing.included_lines, lines_outside_window: ageing.lines_outside_window,
      lines_truncated: ageing.lines_truncated,
    })),
    groups: full.groups,
    lines: perCompany.flatMap(({ result: ageing }) => ageing.lines).sort((a, b) =>
      (a.company_code < b.company_code ? -1 : a.company_code > b.company_code ? 1 : 0) ||
      (a.document_key < b.document_key ? -1 : a.document_key > b.document_key ? 1 : 0) ||
      (a.line_key < b.line_key ? -1 : a.line_key > b.line_key ? 1 : 0)),
  };
  await db.tx(async (tx: any) => {
    if (result.coverage.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingCoverage').entries(
      result.coverage.map((row) => ({ load_id, ...row }))));
    if (result.groups.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingGroups').entries(
      result.groups.map((row) => ({ load_id, ...row }))));
    if (result.lines.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingLines').entries(
      result.lines.map((row) => ({ load_id, ...row }))));
  });
  return result;
}
