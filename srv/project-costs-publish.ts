// Publishes one load's project cost and margin figures. The stored lines are checked, by company, against totals the
// database adds up straight from the loaded project totals; what was loaded is checked by the load's counts.
import { storedTotals } from './project-costs-build.ts';
import type { ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';

export const stageProjectCosts = (db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> =>
  stageMeasure(db, 'project-costs', load_id, expected, () => storedTotals(db, load_id));
export const publishProjectCosts = (db: any, version: number): Promise<void> => publishMeasure(db, 'project-costs', version);
export const rollbackProjectCosts = (db: any): Promise<number> => rollbackMeasure(db, 'project-costs');
