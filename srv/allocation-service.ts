import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { eurCell, eurFigures } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { exportRows } from './export.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { liveVersion } from './summary.ts';
import { parseDecimal, toFixedDecimal } from './measures/decimal.ts';

const GROUPS = 'jod.mart.AllocationGroups';
const money = { type: 'cds.Decimal', precision: 28, scale: 9 };

// Exact decimal text at the allocation store's nine decimal places; never a rounded or formatted guess.
const exact = (value: unknown): string => toFixedDecimal(parseDecimal(String(value ?? '0')), 9);

// The Allocation summary: counts and exact totals per company, basis and currency from the live
// version. Categories are summed only inside one company, basis and currency group; rows for two
// currencies, bases or companies are never added together, so no cross-currency total exists.
async function summariseAllocation(db: any, companies: string[]) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'allocation');
  const groups = await db.run(SELECT.from(GROUPS).where({ version: live.version, company_code: { in: live.published } })
    .columns('company_code', 'basis', 'currency',
      { func: 'sum', args: [{ ref: ['source_line_count'] }], as: 'source_line_count' },
      { func: 'sum', args: [{ ref: ['allocated_share_count'] }], as: 'allocated_share_count' },
      { func: 'sum', args: [{ ref: ['unassigned_line_count'] }], as: 'unassigned_line_count' },
      { func: 'sum', args: [{ ref: ['source_total'] }], as: 'source_total', cast: money },
      { func: 'sum', args: [{ ref: ['allocated_total'] }], as: 'allocated_total', cast: money })
    .groupBy('company_code', 'basis', 'currency')
    .orderBy('company_code', 'basis', 'currency'));
  const totals = groups.map((g: any) => ({
    company_code: g.company_code, basis: g.basis, currency: g.currency,
    source_line_count: Number(g.source_line_count ?? 0),
    allocated_share_count: Number(g.allocated_share_count ?? 0),
    unassigned_line_count: Number(g.unassigned_line_count ?? 0),
    source_total: exact(g.source_total),
    allocated_total: exact(g.allocated_total),
  }));
  return {
    readiness: totals.length ? 'ready' : 'no-data',
    version: live.version,
    not_published: live.missing,
    totals,
  };
}

// The same summary in group currency EUR (decision 37): one row per company and one figure over all of them, from the
// converted PO lines. The counts are those of the company currency rows: the same lines and shares.
async function summariseAllocationEur(db: any, companies: string[], expected: unknown) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'allocation');
  const rate_type = await rateType(db);
  checkRateType(expected, rate_type);
  await eurState(db, 'allocation', live.version, rate_type);
  const scope = { version: live.version, company_code: { in: live.published } };
  const counts = await db.run(SELECT.from(GROUPS).where({ ...scope, basis: 'LOCAL' })
    .columns('company_code',
      { func: 'sum', args: [{ ref: ['source_line_count'] }], as: 'source_line_count' },
      { func: 'sum', args: [{ ref: ['allocated_share_count'] }], as: 'allocated_share_count' },
      { func: 'sum', args: [{ ref: ['unassigned_line_count'] }], as: 'unassigned_line_count' })
    .groupBy('company_code'));
  const counted = new Map(counts.map((row: any) => [row.company_code, row]));
  const { rows, note } = await eurFigures(db, { view: 'jod.core.AllocationEurLines', stored: true, measure: 'allocation',
    load_id: live.load_id, rate_type, where: { load_id: live.load_id, company_code: { in: live.published } } });
  const totals = rows.map((row) => {
    const cell = eurCell([row]);
    const own: any = counted.get(row.company_code);
    return {
      company_code: row.company_code, basis: 'EUR', currency: 'EUR',
      source_line_count: Number(own?.source_line_count ?? 0),
      allocated_share_count: Number(own?.allocated_share_count ?? 0),
      unassigned_line_count: Number(own?.unassigned_line_count ?? 0),
      // The shares add up to the converted lines, so the two are one amount.
      source_total: cell.total, allocated_total: cell.total,
      state: cell.state, lines_without_rate: cell.lines_without_rate,
    };
  });
  const eur = {
    ...note, date_rule: 'order date', ...eurCell(rows),
    companies: rows.map((row) => ({ company_code: row.company_code, ...eurCell([row]) })),
  };
  return { readiness: totals.length ? 'ready' : 'no-data', version: live.version, not_published: live.missing, totals, eur };
}

// Distinct filter values from every published group row in the live version and chosen
// companies, never from a truncated line page. Each dimension is a small grouped query.
async function filterOptionsFor(db: any, companies: string[]) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'allocation');
  const scope = { version: live.version, company_code: { in: live.published } };
  const distinct = async (column: 'company_code' | 'basis' | 'currency' | 'category'): Promise<string[]> => {
    const rows = await db.run(SELECT.from(GROUPS).columns(column).where(scope).groupBy(column).orderBy(column));
    return rows.map((row: any) => row[column]).filter((value: unknown) => typeof value === 'string' && value !== '');
  };
  const [companyCodes, bases, currencies, categories] = await Promise.all([
    distinct('company_code'), distinct('basis'), distinct('currency'), distinct('category'),
  ]);
  return { version: live.version, companies: companyCodes, bases, currencies, categories };
}

export default class AllocationService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'allocation', 'Allocation');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = eurAsked(req.data.currency_view) ? await summariseAllocationEur(db, companies, req.data.expected_rate_type)
        : await summariseAllocation(db, companies);
      await recordQuery(db, req.user.id, 'AllocationService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('filterOptions', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await filterOptionsFor(db, companies);
      await recordQuery(db, req.user.id, 'AllocationService.filterOptions', JSON.stringify(req.data));
      return answer;
    });
    for (const entity of ['Coverage', 'Groups', 'Lines', 'GroupsEur', 'LinesEur']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `AllocationService.${entity}`, this as any));
    }
    return super.init();
  }
}
