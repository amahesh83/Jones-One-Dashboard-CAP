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

// Decision 10 and plan step 6.12. The EUR view stays off until the evidence and an owner decision are on main.
export const CURRENCY_POLICY = {
  eur_view_on: false,
  in_force: 'Amounts are shown in the document currency and in the company local currency, side by side. ' +
    'They are never added across currencies. Each figure says which one it is.',
  planned: 'A single group view in EUR is planned (step 6.12) and is switched off. It starts only when exchange-rate ' +
    'evidence and an owner decision lifting decision 10 are recorded. Planned rules: the rate on the posting date for ' +
    'invoiced, paid and received; on the PO date for committed; the month-end rate on the as-of date for open commitment ' +
    'and ageing. Each allocated line is converted and rounded half-up to 2 decimals, then summed; at most 0.01 EUR ' +
    'difference per group; a missing rate stops the view instead of guessing.',
};
