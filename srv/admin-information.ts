// The Information page rules (plan step 7.7). The text comes from the measure sheets through the generated
// catalogue; the only things read from the database are which version of each measure is live, when it was loaded
// and where that load's rows came from.
import cds from '@sap/cds';
import { MEASURE_SHEETS } from './admin-information-catalogue.ts';

// Sheet to the id used for its published data (`@jod.measure`). Sheets with no published data yet have no id.
export const SHEET_MEASURE: Record<string, string> = {
  allocation: 'allocation', 'commitment-ageing': 'commitment-ageing', committed: 'committed',
  'down-payment-chains': 'down-payment-chains', 'fiscal-periods': 'fiscal-periods', invoiced: 'invoiced',
  lifecycle: 'lifecycle', 'open-commitment': 'open-commitment', paid: 'paid', 'payables-ageing': 'payables-ageing',
  'incomplete-origin': 'incomplete-origin', intercompany: 'intercompany', people: 'people',
  'po-counts': 'po-counts', 'project-costs': 'project-costs', received: 'received', timing: 'invoice-timing',
  'recoverable-money': 'recoverable-money',
};

export interface MeasureInfo {
  measure: string | null; sheet: string; title: string; status: string; definition: string; tooltip: string | null;
  live_version: number | null; live_since: string | null; loaded_at: string | null; source: string | null;
}

export async function measureInfo(db: any): Promise<MeasureInfo[]> {
  const { SELECT } = (cds as any).ql;
  const [active, versions, loads]: any[][] = await Promise.all([
    db.run(SELECT.from('jod.mart.Active')),
    db.run(SELECT.from('jod.mart.Versions').columns('measure', 'version', 'load_id')),
    db.run(SELECT.from('jod.raw.Loads').columns('load_id', 'loaded_at', 'source')),
  ]);
  const loadOf = new Map<string, any>(loads.map((load) => [load.load_id, load]));
  return MEASURE_SHEETS.map((sheet) => {
    const measure = SHEET_MEASURE[sheet.sheet] ?? null;
    const live = measure ? active.find((row) => row.measure === measure) : undefined;
    const version = live ? versions.find((row) => row.measure === measure && row.version === live.version) : undefined;
    return {
      measure, sheet: sheet.sheet, title: sheet.title, status: sheet.status, definition: sheet.definition, tooltip: sheet.tooltip,
      live_version: live?.version ?? null, live_since: live?.changed_at ?? null,
      loaded_at: loadOf.get(version?.load_id)?.loaded_at ?? null,
      source: loadOf.get(version?.load_id)?.source ?? null,
    };
  });
}

// Decisions 37/38 amended decision 10: Group EUR is a server-converted view for the reports that have one;
// Information shows the current policy text and never claims unverified rates or coverage.
export const CURRENCY_POLICY = {
  eur_view_on: true,
  in_force: 'Amounts are shown in the document currency and in the company local currency, side by side. ' +
    'They are never added across currencies. Each figure says which one it is. Where a report has a Group EUR ' +
    'view, the server converts and adds at the same published version using the rate type chosen in Administration; ' +
    'the browser never converts or adds across currencies. Reports without an EUR view keep their own currencies.',
  planned: 'Group EUR is built on the reports that have an EUR view (for example Invoiced, Paid, Committed, ' +
    'Open Commitment, Commitment Ageing, Received, Payables Ageing, People, Allocation, Intercompany, Fiscal Trend, ' +
    'Supplier classes, Down Payment Chains and DPC list). The rate type is set by an administrator ' +
    '(currency.eur_rate_type, default EURX; M and P are also supported). Each report follows its own rate date: ' +
    'translation date for Invoiced, Paid, Supplier classes, Fiscal Trend and Incomplete Origin; order date for ' +
    'Committed, Allocation, People and order status; key date for Open Commitment, Commitment Ageing and Payables ' +
    'Ageing; period end for Down Payment Chains; posting date for Received. Each line is converted and rounded ' +
    'half-up to 2 decimals, then totalled; a missing rate is shown as missing and incomplete, never zero or guessed; ' +
    'a failed reconciliation check holds EUR back for that report. Reports without an EUR view (for example ' +
    'Recoverable Money and Invoiced by company) stay in company or document currency only; count-only reports show no ' +
    'amounts in Group EUR.',
};
